package vn.quettailieu.scanner;

import android.app.Activity;
import android.content.Context;

import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;
import org.robolectric.shadows.ShadowToast;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.Callable;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** Ghi file: ghi đè, hết dung lượng, bị ngắt giữa chừng — không mất dữ liệu cũ, không để lại file dở, có báo cho người dùng. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class StorageTest {
    private Context app;

    @Before
    public void setUp() throws Exception {
        app = RuntimeEnvironment.getApplication();
        Fx.reset();
    }

    private ActivityController<DocumentActivity> docScreen(DocStore.Doc d) throws Exception {
        ActivityController<DocumentActivity> c = Robolectric.buildActivity(DocumentActivity.class, Fx.open(app, DocumentActivity.class, d)).setup();
        Fx.spin(30);
        return c;
    }

    private static String tail(File f) throws IOException {
        byte[] b = DocStore.readBytes(f);
        int n = Math.min(32, b.length);
        return new String(b, b.length - n, n, "ISO-8859-1").trim();
    }

    private static int count(File dir, String prefix) {
        int n = 0;
        for (String s : dir.list()) if (s.startsWith(prefix)) n++;
        return n;
    }

    // ------------------------------------------------------------------ nơi người dùng chọn

    @Test
    public void overwritingLongerPdfLeavesNoTail() throws Exception {
        Fx.Docs prov = Fx.docs(app);
        DocStore.Doc d = Fx.doc(app, 1);
        File t = new File(prov.dir, "cu.pdf");
        byte[] old = new byte[900 * 1024];
        Arrays.fill(old, (byte) 'Z');
        Fx.write(t, old);
        ActivityController<DocumentActivity> c = docScreen(d);
        Exporter.savePdfTo(c.get(), d, Fx.docUri("cu.pdf"));
        Fx.waitToast("Đã lưu PDF");
        assertTrue("phần đuôi của file cũ còn lại sau PDF mới: " + tail(t), tail(t).endsWith("%%EOF"));
        assertEquals("dọn file tạm", 0, count(app.getCacheDir(), Exporter.SAVE_PREFIX));
        c.pause().stop().destroy();
    }

    @Test
    public void overwritingLongerWordLeavesNoTail() throws Exception {
        Fx.Docs prov = Fx.docs(app);
        DocStore.Doc d = Fx.doc(app, 1);
        File t = new File(prov.dir, "cu.docx");
        byte[] old = new byte[2000 * 1024];
        Arrays.fill(old, (byte) 'Z');
        Fx.write(t, old);
        ActivityController<DocumentActivity> c = docScreen(d);
        WordExport.saveTo(c.get(), d, Fx.docUri("cu.docx"));
        Fx.waitToast("Đã lưu file Word");
        java.util.zip.ZipFile z = new java.util.zip.ZipFile(t);
        assertTrue(z.getEntry("word/document.xml") != null);
        z.close();
        assertTrue("dài " + t.length(), t.length() < old.length);
        assertEquals("dọn file tạm", 0, count(app.getCacheDir(), Exporter.SAVE_PREFIX));
        c.pause().stop().destroy();
    }

    @Test
    public void providerWithoutTruncateModeStillWorks() throws Exception {
        Fx.Docs prov = Fx.docs(app);
        prov.refuseWt = true;
        DocStore.Doc d = Fx.doc(app, 1);
        File t = new File(prov.dir, "moi2.pdf");
        byte[] old = new byte[900 * 1024];
        Fx.write(t, old);
        ActivityController<DocumentActivity> c = docScreen(d);
        Exporter.savePdfTo(c.get(), d, Fx.docUri("moi2.pdf"));
        Fx.waitToast("Đã lưu PDF");
        assertTrue(new String(DocStore.readBytes(t), "ISO-8859-1").startsWith("%PDF"));
        assertTrue(tail(t), tail(t).endsWith("%%EOF"));
        c.pause().stop().destroy();
    }

    @Test
    public void failedExportKeepsTheFileUserWantedToOverwrite() throws Exception {
        Fx.Docs prov = Fx.docs(app);
        DocStore.Doc d = Fx.doc(app, 1);
        File t = new File(prov.dir, "quantrong.pdf");
        Fx.write(t, "noi dung cu".getBytes("UTF-8"));
        // ảnh kết quả của trang chưa có: chưa ghi được gì
        assertTrue(d.file(d.pages.get(0).out).delete());
        Activity a = Robolectric.buildActivity(Activity.class).setup().get();
        Exporter.savePdfTo(a, d, Fx.docUri("quantrong.pdf"));
        Fx.spin(100);
        assertTrue("chưa ghi gì mà đã xoá file có sẵn của người dùng", t.exists());
        assertEquals("noi dung cu", DocStore.readText(t));
        WordExport.saveTo(a, d, Fx.docUri("quantrong.pdf"));
        Fx.spin(100);
        assertTrue("Word: chưa ghi gì mà đã xoá file có sẵn của người dùng", t.exists());
        assertEquals("noi dung cu", DocStore.readText(t));
    }

    @Test
    public void pdfThatCannotBeBuiltKeepsTheExistingFile() throws Exception {
        Fx.Docs prov = Fx.docs(app);
        DocStore.Doc d = Fx.doc(app, 1);
        File t = new File(prov.dir, "quantrong2.pdf");
        Fx.write(t, "noi dung cu".getBytes("UTF-8"));
        // ảnh kết quả hỏng: lỗi xảy ra khi đang dựng PDF
        Fx.write(d.file(d.pages.get(0).out), "hong".getBytes("UTF-8"));
        Activity a = Robolectric.buildActivity(Activity.class).setup().get();
        Exporter.savePdfTo(a, d, Fx.docUri("quantrong2.pdf"));
        Fx.waitToast("Lỗi lưu PDF");
        assertEquals("noi dung cu", DocStore.readText(t));
        assertEquals(0, count(app.getCacheDir(), Exporter.SAVE_PREFIX));
    }

    @Test
    public void failedExportRemovesTheEmptyFile() throws Exception {
        Fx.Docs prov = Fx.docs(app);
        DocStore.Doc d = Fx.doc(app, 1);
        final File t = new File(prov.dir, "rong.pdf");
        Fx.write(t, new byte[0]);
        assertTrue(d.file(d.pages.get(0).out).delete());
        Activity a = Robolectric.buildActivity(Activity.class).setup().get();
        Exporter.savePdfTo(a, d, Fx.docUri("rong.pdf"));
        Fx.until("dọn file rỗng do bộ chọn vừa tạo", new Callable<Boolean>() {
            @Override
            public Boolean call() {
                return !t.exists();
            }
        });
    }

    @Test
    public void noRoomAtTheTargetIsReportedAndCleaned() throws Exception {
        Fx.Docs prov = Fx.docs(app);
        DocStore.Doc d = Fx.doc(app, 1);
        File t = new File(prov.dir, "day.pdf");
        Fx.write(t, new byte[0]);
        prov.noRoom.add("day.pdf");
        ActivityController<DocumentActivity> c = docScreen(d);
        Exporter.savePdfTo(c.get(), d, Fx.docUri("day.pdf"));
        Fx.waitToast("hết dung lượng");
        assertFalse("để lại file PDF hỏng", t.exists());
        c.pause().stop().destroy();
    }

    @Test
    public void emptyTargetOfAKilledSaveIsRemovedAtNextStart() throws Exception {
        Fx.Docs prov = Fx.docs(app);
        final File empty = new File(prov.dir, "ngat.docx"), done = new File(prov.dir, "xong.docx");
        Fx.write(empty, new byte[0]);
        Fx.write(done, new byte[0]);
        // hai lần lưu bắt đầu rồi tiến trình bị tắt: một lần chưa ghi gì, một lần đã ghi xong nội dung
        new SaveTarget(app, Fx.docUri("ngat.docx"));
        new SaveTarget(app, Fx.docUri("xong.docx"));
        Fx.write(done, "noi dung".getBytes("UTF-8"));
        SaveTarget.cleanPending(app);
        assertTrue("lần lưu còn đang chạy trong chính tiến trình này thì không được đụng tới file đích của nó", empty.exists());
        Fx.forgetMemory();
        SaveTarget.cleanPending(app);
        assertFalse("file rỗng còn lại ở nơi người dùng chọn", empty.exists());
        assertTrue(done.exists());
        // chỉ làm một lần
        Fx.write(empty, new byte[0]);
        SaveTarget.cleanPending(app);
        assertTrue(empty.exists());
    }

    @Test
    public void secondSaveWhileBusyCleansItsTarget() throws Exception {
        Fx.Docs prov = Fx.docs(app);
        DocStore.Doc d = Fx.doc(app, 1);
        final File a = new File(prov.dir, "a.pdf"), b = new File(prov.dir, "b.pdf");
        Fx.write(a, new byte[0]);
        Fx.write(b, new byte[0]);
        ActivityController<DocumentActivity> c = docScreen(d);
        Exporter.savePdfTo(c.get(), d, Fx.docUri("a.pdf"));
        Exporter.savePdfTo(c.get(), d, Fx.docUri("b.pdf"));
        Fx.waitToast("Đã lưu PDF");
        assertTrue(a.length() > 1000);
        Fx.until("dọn file của lần lưu bị bỏ", new Callable<Boolean>() {
            @Override
            public Boolean call() {
                return !b.exists();
            }
        });
        c.pause().stop().destroy();
    }

    // ------------------------------------------------------------------ hết dung lượng trong bộ nhớ của ứng dụng

    @Test
    public void editorStaysOpenWhenSavingFails() throws Exception {
        DocStore.Doc d = Fx.doc(app, 1);
        ActivityController<EditorActivity> c = Robolectric.buildActivity(EditorActivity.class, Fx.open(app, EditorActivity.class, d)).setup();
        Fx.spin(100);
        Fx.full(new File(d.dir, "doc.json.tmp"));
        Fx.byDesc(c.get(), "Xong").performClick();
        Fx.spin(200);
        assertFalse("không ghi được doc.json mà vẫn đóng màn hình như đã lưu", c.get().isFinishing());
        assertTrue("phải báo hết dung lượng, đang là: " + ShadowToast.getTextOfLatestToast(), Fx.toasted("dung lượng"));
        // có chỗ lại thì lưu được
        new File(d.dir, "doc.json.tmp").delete();
        Fx.byDesc(c.get(), "Xong").performClick();
        Fx.waitFinishing(c.get());
        c.pause().stop().destroy();
    }

    @Test
    public void headerThatCannotBeSavedIsNotAnnouncedAsApplied() throws Exception {
        DocStore.Doc d = Fx.doc(app, 2);
        ActivityController<EditorActivity> c = Robolectric.buildActivity(EditorActivity.class, Fx.open(app, EditorActivity.class, d)).setup();
        Fx.spin(100);
        File b = Fx.block(d);
        Edits.Header h = new Edits.Header();
        h.text = "Phòng Tổ chức";
        c.get().setHeader(h);
        Fx.spin(100);
        assertTrue("phải báo không lưu được, đang là: " + ShadowToast.getTextOfLatestToast(), Fx.toasted("Không lưu được"));
        assertFalse("không lưu được mà vẫn báo đã áp dụng", Fx.toasted("Đã áp dụng"));
        Fx.unblock(b);
        c.get().setHeader(null);
        Fx.spin(100);
        assertTrue(Fx.toasted("Đã gỡ"));
        c.pause().stop().destroy();
    }

    @Test
    public void pageThatCannotBeRemovedComesBack() throws Exception {
        DocStore.Doc d = Fx.doc(app, 3);
        DocStore.Page p = d.pages.get(1);
        File b = Fx.block(d);
        try {
            DocStore.removePage(d, p);
            fail("không ghi được doc.json mà vẫn coi như đã xoá trang");
        } catch (IOException expected) {
        }
        assertEquals("trang phải còn ở đúng chỗ (trên đĩa nó vẫn còn)", 1, d.pages.indexOf(p));
        assertTrue("ảnh gốc của trang còn trong doc.json thì không được xoá", d.file(p.src).exists());
        Fx.unblock(b);
        DocStore.removePage(d, p);
        assertEquals(2, d.pages.size());
        assertFalse(d.file(p.src).exists());
    }

    @Test
    public void refusedRemovalKeepsThePageNumbers() throws Exception {
        DocStore.Doc d = Fx.doc(app, 3);
        d.header = new Edits.Header();
        d.header.pageNum = true;
        DocStore.write(d);
        String first = d.pages.get(0).hdr;
        assertTrue(first, first.endsWith("1/3"));
        File b = Fx.block(d);
        try {
            DocStore.removePage(d, d.pages.get(1));
            fail();
        } catch (IOException expected) {
        }
        assertEquals("trang không xoá được thì số trang in trên các trang khác phải như cũ", first, d.pages.get(0).hdr);
        assertTrue(d.pages.get(2).hdr.endsWith("3/3"));
        Fx.unblock(b);
    }

    @Test
    public void droppingSeveralPagesIsAllOrNothing() throws Exception {
        DocStore.Doc d = Fx.doc(app, 4);
        List<DocStore.Page> before = new ArrayList<>(d.pages);
        List<DocStore.Page> drop = Arrays.asList(d.pages.get(1), d.pages.get(3));
        File b = Fx.block(d);
        try {
            DocStore.removePages(d, drop);
            fail();
        } catch (IOException expected) {
        }
        assertEquals("trả lại đúng thứ tự cũ", before, d.pages);
        Fx.unblock(b);
        DocStore.removePages(d, drop);
        assertEquals(Arrays.asList(before.get(0), before.get(2)), d.pages);
        assertFalse(d.file(drop.get(0).src).exists() || d.file(drop.get(1).src).exists());
        assertTrue(d.file(before.get(0).src).exists() && d.file(before.get(2).src).exists());
    }

    @Test
    public void removingAPageWorksWhenOnlyItsOwnImagesFreeTheRoom() throws Exception {
        DocStore.Doc d = Fx.doc(app, 2);
        DocStore.Page p = d.pages.get(0);
        // lần ghi đầu hết chỗ (sau đó liên kết /dev/full bị dọn như file tạm): phải bỏ ảnh dựng lại được rồi thử lại
        Fx.full(new File(d.dir, "doc.json.tmp"));
        DocStore.removePage(d, p);
        assertEquals(1, d.pages.size());
        assertFalse(d.file(p.src).exists());
        assertFalse(DocStore.readText(new File(d.dir, "doc.json")).contains(p.id));
    }

    @Test
    public void retakeThatCannotBeSavedKeepsTheOldPage() throws Exception {
        DocStore.Doc d = Fx.doc(app, 1);
        DocStore.Page p = d.pages.get(0);
        String src = p.src, out = p.out;
        File shot = Fx.jpeg(app, "chup.jpg", 500, 700, 3);
        File b = Fx.block(d);
        try {
            DocStore.replaceSource(d, p, shot, new int[]{500, 700}, new float[]{0, 0, 500, 0, 500, 700, 0, 700}, false, -1);
            fail();
        } catch (IOException expected) {
        }
        assertEquals(src, p.src);
        assertEquals(out, p.out);
        assertTrue(d.file(src).exists() && d.file(out).exists());
        Fx.unblock(b);
        assertEquals("ảnh mới không dùng được dọn đi", 1, Fx.countSuffix(d.dir, "_src.jpg"));
    }

    // ------------------------------------------------------------------ chép file, dọn rác

    @Test
    public void failedCopyLeavesNothing() throws Exception {
        File to = new File(app.getCacheDir(), "dich.jpg");
        try {
            DocStore.copy(new InputStream() {
                int n;

                @Override
                public int read() throws IOException {
                    if (n++ > 200000) throw new IOException("đứt giữa chừng");
                    return 1;
                }
            }, to);
            fail();
        } catch (IOException expected) {
        }
        assertFalse("chép dở để lại file cụt", to.exists());
        assertEquals(0, count(app.getCacheDir(), "dich.jpg"));
    }

    @Test
    public void failedCopyKeepsOldTarget() throws Exception {
        File to = new File(app.getCacheDir(), "dich2.jpg");
        Fx.write(to, "cu".getBytes("UTF-8"));
        try {
            DocStore.copy(new InputStream() {
                @Override
                public int read() throws IOException {
                    throw new IOException("đứt");
                }
            }, to);
            fail();
        } catch (IOException expected) {
        }
        assertEquals("cu", DocStore.readText(to));
    }

    @Test
    public void leftoversAreCleanedButFilesInUseStay() throws Exception {
        DocStore.Doc d = Fx.doc(app, 1);
        DocStore.Page p = d.pages.get(0);
        Edits.Mark m = new Edits.Mark();
        m.type = Edits.Mark.SIGN;
        m.file = "sg_sdangdung.png";
        m.size = 0.3f;
        ArrayList<Edits.Mark> ms = new ArrayList<>();
        ms.add(m);
        p.marks = Edits.marksToJson(ms);
        String[] stale = {"s_moc_coi_src.jpg", "sg_scu.png", "collage_1.jpg", "w_cu.jpg", "doc.json.tmp", "x.jpg.part"};
        for (String n : stale) {
            Fx.write(new File(d.dir, n), new byte[]{1});
            assertTrue(new File(d.dir, n).setLastModified(System.currentTimeMillis() - 3 * 24 * 3600 * 1000L));
        }
        File used = new File(d.dir, "sg_sdangdung.png"), fresh = new File(d.dir, "s_moi_src.jpg");
        Fx.write(used, new byte[]{1});
        assertTrue(used.setLastModified(System.currentTimeMillis() - 3 * 24 * 3600 * 1000L));
        Fx.write(fresh, new byte[]{1});
        DocStore.save(d);
        for (String n : stale) if (n.endsWith(".tmp")) Fx.write(new File(d.dir, n), new byte[]{1});
        new File(d.dir, "doc.json.tmp").setLastModified(1);
        Processor.gc(d.dir, Processor.referenced(d));
        final File first = new File(d.dir, stale[0]);
        Fx.until("dọn file mồ côi", new Callable<Boolean>() {
            @Override
            public Boolean call() {
                return !first.exists();
            }
        });
        Fx.spin(50);
        List<String> left = Arrays.asList(d.dir.list());
        for (String n : stale) assertFalse("còn rác " + n, left.contains(n));
        assertTrue("chữ ký đang dùng bị dọn mất", used.exists());
        assertTrue("ảnh vừa ghi (chưa kịp lưu tài liệu) bị dọn", fresh.exists());
        assertTrue(d.file(p.src).exists() && d.file(p.warp).exists() && d.file(p.out).exists());
    }
}
