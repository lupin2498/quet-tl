package vn.quettailieu.scanner;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;

import java.io.File;
import java.util.ArrayList;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

/**
 * Vòng đời màn hình: bấm Home / xoay cấu hình / "Không giữ hoạt động" giữa lúc đang vẽ hoặc đang xuất file không được làm mất
 * việc của người dùng, và dữ liệu lớn không được đi qua Binder (Bundle, Intent).
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class LifecycleTest {
    /** Giao dịch Binder của cả tiến trình chung nhau ~1 MB: một màn hình chỉ nên dùng một phần nhỏ. */
    private static final int BINDER_SAFE = 200 * 1024;

    private Context app;
    private CountDownLatch held;

    @Before
    public void setUp() throws Exception {
        app = RuntimeEnvironment.getApplication();
        Fx.reset();
    }

    @After
    public void tearDown() throws Exception {
        if (held != null) held.countDown();
        Fx.spin(50);
    }

    private Intent pageIntent(Class<?> k, DocStore.Doc d) {
        Intent i = Fx.open(app, k, d);
        i.putExtra("pageId", d.pages.get(0).id);
        i.putExtra("tool", MarkupActivity.BRUSH);
        return i;
    }

    private ActivityController<MarkupActivity> markup(DocStore.Doc d) throws Exception {
        ActivityController<MarkupActivity> c = Robolectric.buildActivity(MarkupActivity.class, pageIntent(MarkupActivity.class, d)).setup();
        Fx.waitLoaded(c.get(), "Trang đang đánh dấu");
        return c;
    }

    private ActivityController<DocumentActivity> docScreen(DocStore.Doc d) throws Exception {
        ActivityController<DocumentActivity> c = Robolectric.buildActivity(DocumentActivity.class, Fx.open(app, DocumentActivity.class, d)).setup();
        Fx.spin(30);
        return c;
    }

    // ------------------------------------------------------------------ nét vẽ

    @Test
    public void manyBrushStrokesSurviveHomeAndReturn() throws Exception {
        DocStore.Doc d = Fx.doc(app, 1);
        ActivityController<MarkupActivity> c = markup(d);
        MarkView v = (MarkView) Fx.byDesc(c.get(), "Trang đang đánh dấu");
        for (int i = 0; i < 24; i++) Fx.stroke(v, 160, 0.2f + 0.02f * i);
        assertEquals(24, v.marks.size());
        Bundle b = new Bundle();
        c.pause().stop();
        c.saveInstanceState(b);
        int n = Fx.parcelSize(b);
        assertTrue("bấm Home khi có 24 nét vẽ: trạng thái " + n / 1024 + " KB (quá ~1 MB là ứng dụng bị hệ thống dừng)", n < BINDER_SAFE);
        c.destroy();
        // cả tiến trình bị thu hồi khi ở nền rồi dựng lại: còn đủ nét, còn hoàn tác / làm lại được
        Fx.forgetMemory();
        ActivityController<MarkupActivity> c2 = Robolectric.buildActivity(MarkupActivity.class, pageIntent(MarkupActivity.class, d))
                .create(b).start().restoreInstanceState(b).resume().visible();
        Fx.waitLoaded(c2.get(), "Trang đang đánh dấu");
        MarkView v2 = (MarkView) Fx.byDesc(c2.get(), "Trang đang đánh dấu");
        assertEquals(24, v2.marks.size());
        Fx.byDesc(c2.get(), "Hoàn tác").performClick();
        Fx.byDesc(c2.get(), "Hoàn tác").performClick();
        assertEquals(22, v2.marks.size());
        Fx.byDesc(c2.get(), "Làm lại").performClick();
        assertEquals(23, v2.marks.size());
        c2.get().finish();
        c2.pause().stop().destroy();
        assertEquals("đóng màn hình thì dọn file trạng thái", 0, new File(app.getFilesDir(), "state").list().length);
    }

    @Test
    public void manyBrushStrokesReachTheEditor() throws Exception {
        DocStore.Doc d = Fx.doc(app, 1);
        ActivityController<EditorActivity> ed = Robolectric.buildActivity(EditorActivity.class, Fx.open(app, EditorActivity.class, d)).setup();
        Fx.spin(100);
        Fx.clickText(ed.get(), "Brush");
        Fx.spin(50);
        Intent launched = shadowOf(ed.get()).getNextStartedActivityForResult().intent;
        ActivityController<MarkupActivity> c = Robolectric.buildActivity(MarkupActivity.class, launched).setup();
        Fx.waitLoaded(c.get(), "Trang đang đánh dấu");
        MarkView v = (MarkView) Fx.byDesc(c.get(), "Trang đang đánh dấu");
        for (int i = 0; i < 60; i++) Fx.stroke(v, 400, 0.1f + 0.012f * i);
        Fx.byDesc(c.get(), "Áp dụng").performClick();
        assertTrue(c.get().isFinishing());
        Intent res = shadowOf(c.get()).getResultIntent();
        int n = Fx.parcelSize(res);
        assertTrue("bấm ✓ với 60 nét: kết quả " + n / 1024 + " KB đi qua Binder", n < BINDER_SAFE);
        c.pause().stop().destroy();
        // màn hình chỉnh sửa bị thu hồi khi đang ở dưới, tiến trình cũng vậy: kết quả vẫn tới nơi
        Fx.forgetMemory();
        shadowOf(ed.get()).receiveResult(launched, Activity.RESULT_OK, res);
        Fx.spin(50);
        assertEquals(60, Edits.marksFromJson(d.pages.get(0).marks).size());
        assertEquals("nhận xong thì dọn file chuyển", 0, new File(app.getFilesDir(), "state").list().length);
        ed.pause().stop().destroy();
    }

    @Test
    public void lostResultDoesNotWipeExistingMarks() throws Exception {
        DocStore.Doc d = Fx.doc(app, 1);
        ActivityController<EditorActivity> ed = Robolectric.buildActivity(EditorActivity.class, Fx.open(app, EditorActivity.class, d)).setup();
        Fx.spin(100);
        Fx.clickText(ed.get(), "Brush");
        Intent launched = shadowOf(ed.get()).getNextStartedActivityForResult().intent;
        Edits.Mark m = new Edits.Mark();
        m.type = Edits.Mark.TEXT;
        m.text = "chữ";
        m.size = 0.05f;
        ArrayList<Edits.Mark> ms = new ArrayList<>();
        ms.add(m);
        d.pages.get(0).marks = Edits.marksToJson(ms);
        Intent res = new Intent();
        res.putExtra(MarkupActivity.EXTRA_MARKS, "h_khong_con");
        shadowOf(ed.get()).receiveResult(launched, Activity.RESULT_OK, res);
        assertEquals("không đọc được kết quả thì giữ nguyên, không coi là đã xoá hết", 1, Edits.marksFromJson(d.pages.get(0).marks).size());
        ed.pause().stop().destroy();
    }

    @Test
    public void manyEraseStrokesSurviveHome() throws Exception {
        DocStore.Doc d = Fx.doc(app, 1);
        ActivityController<EraseActivity> c = Robolectric.buildActivity(EraseActivity.class, pageIntent(EraseActivity.class, d)).setup();
        Fx.waitLoaded(c.get(), "Trang đang xóa");
        View v = Fx.byDesc(c.get(), "Trang đang xóa");
        for (int k = 0; k < 40; k++) Fx.stroke(v, 400, 0.13f + 0.018f * k);
        Bundle b = new Bundle();
        c.pause().stop();
        c.saveInstanceState(b);
        int n = Fx.parcelSize(b);
        assertTrue("trạng thái " + n / 1024 + " KB", n < BINDER_SAFE);
        c.destroy();
        Fx.forgetMemory();
        ActivityController<EraseActivity> c2 = Robolectric.buildActivity(EraseActivity.class, pageIntent(EraseActivity.class, d))
                .create(b).start().restoreInstanceState(b).resume().visible();
        Fx.waitLoaded(c2.get(), "Trang đang xóa");
        Fx.byDesc(c2.get(), "Áp dụng").performClick();
        Fx.waitFinishing(c2.get());
        Intent res = shadowOf(c2.get()).getResultIntent();
        assertTrue("kết quả " + Fx.parcelSize(res) / 1024 + " KB", Fx.parcelSize(res) < BINDER_SAFE);
        String json = Handoff.get(app, res.getStringExtra(EraseActivity.EXTRA_ERASE));
        assertTrue("còn " + Edits.eraseFromJson(json).size() + " nét", Edits.eraseFromJson(json).size() >= 20);
        c2.pause().stop().destroy();
    }

    @Test
    public void historyIsTrimmedNotTheContent() {
        ArrayList<String> undo = new ArrayList<>(), redo = new ArrayList<>();
        char[] big = new char[900 * 1000];
        java.util.Arrays.fill(big, 'x');
        for (int i = 0; i < 9; i++) undo.add(i + new String(big));
        redo.add("[\"làm lại\"]");
        Handoff.State st = Handoff.unpack(Handoff.pack("[nội dung]", undo, redo));
        assertEquals("[nội dung]", st.main);
        assertEquals("giữ các bước gần nhất", 4, st.undo.size());
        assertTrue(st.undo.get(3).startsWith("8"));
        assertEquals(1, st.redo.size());
        Handoff.State empty = Handoff.unpack(Handoff.pack("", new ArrayList<String>(), new ArrayList<String>()));
        assertEquals("", empty.main);
        assertTrue(empty.undo.isEmpty() && empty.redo.isEmpty());
        // bước hoàn tác về trang trống là chuỗi rỗng: không được rơi mất
        undo.clear();
        undo.add("");
        assertEquals(1, Handoff.unpack(Handoff.pack("a", undo, redo)).undo.size());
    }

    // ------------------------------------------------------------------ bỏ thay đổi phải hỏi

    @Test
    public void leavingMarkupAsksBeforeDiscarding() throws Exception {
        DocStore.Doc d = Fx.doc(app, 1);
        ActivityController<MarkupActivity> c = markup(d);
        Fx.stroke(Fx.byDesc(c.get(), "Trang đang đánh dấu"), 40, 0.4f);
        Fx.byDesc(c.get(), "Hủy").performClick();
        assertFalse("bỏ nét vừa vẽ mà không hỏi", c.get().isFinishing());
        assertNotNull(Fx.dialog());
        Fx.dialog().getButton(android.content.DialogInterface.BUTTON_NEGATIVE).performClick();
        Fx.spin(20);
        assertFalse(c.get().isFinishing());
        // vẽ rồi hoàn tác hết: không còn gì để mất thì đóng luôn
        Fx.byDesc(c.get(), "Hoàn tác").performClick();
        c.get().onBackPressed();
        assertTrue(c.get().isFinishing());
        c.pause().stop().destroy();
    }

    @Test
    public void discardingMarkupLeavesThePageAlone() throws Exception {
        DocStore.Doc d = Fx.doc(app, 1);
        ActivityController<MarkupActivity> c = markup(d);
        Fx.stroke(Fx.byDesc(c.get(), "Trang đang đánh dấu"), 40, 0.4f);
        c.get().onBackPressed();
        Fx.dialog().getButton(android.content.DialogInterface.BUTTON_POSITIVE).performClick();
        Fx.spin(20);
        assertTrue(c.get().isFinishing());
        assertEquals(Activity.RESULT_CANCELED, shadowOf(c.get()).getResultCode());
        assertNull(d.pages.get(0).marks);
        c.pause().stop().destroy();
    }

    @Test
    public void leavingEraseAsksBeforeDiscarding() throws Exception {
        DocStore.Doc d = Fx.doc(app, 1);
        ActivityController<EraseActivity> c = Robolectric.buildActivity(EraseActivity.class, pageIntent(EraseActivity.class, d)).setup();
        Fx.waitLoaded(c.get(), "Trang đang xóa");
        Fx.stroke(Fx.byDesc(c.get(), "Trang đang xóa"), 60, 0.3f);
        Fx.spin(300);
        c.get().onBackPressed();
        assertFalse("bỏ chỗ vừa xoá mà không hỏi", c.get().isFinishing());
        assertNotNull(Fx.dialog());
        Fx.dialog().getButton(android.content.DialogInterface.BUTTON_POSITIVE).performClick();
        Fx.spin(20);
        assertTrue(c.get().isFinishing());
        c.pause().stop().destroy();
        // không làm gì thì đóng luôn
        ActivityController<EraseActivity> c2 = Robolectric.buildActivity(EraseActivity.class, pageIntent(EraseActivity.class, d)).setup();
        Fx.waitLoaded(c2.get(), "Trang đang xóa");
        c2.get().onBackPressed();
        assertTrue(c2.get().isFinishing());
        c2.pause().stop().destroy();
    }

    // ------------------------------------------------------------------ màn hình cắt

    /** Bấm "Tự động cắt" rồi kéo góc ngay trong lúc máy còn đang tìm mép: tìm xong không được giật khung khỏi tay người dùng. */
    @Test
    public void dragWhileDetectingKeepsUserFrame() throws Exception {
        DocStore.Doc d = Fx.doc(app, 1);
        Intent i = new Intent(app, CropActivity.class);
        i.putExtra(CropActivity.EXTRA_PATH, new File(d.dir, d.pages.get(0).src).getPath());
        i.putExtra(CropActivity.EXTRA_QUAD, new float[]{100, 120, 520, 120, 520, 760, 100, 760});
        i.putExtra(CropActivity.EXTRA_AUTO, false);
        ActivityController<CropActivity> c = Robolectric.buildActivity(CropActivity.class, i).setup();
        final CropView v = (CropView) Fx.byType(c.get(), CropView.class);
        Fx.until("màn hình cắt nạp xong", new Callable<Boolean>() {
            @Override
            public Boolean call() {
                return v.getQuad() != null;
            }
        });
        held = Fx.hold(Processor.IO, 2);
        Fx.clickText(c.get(), "Tự động cắt");
        float[] q = v.getQuad(), p = Fx.cropPoint(v, 620, 877, q[0], q[1]);
        Fx.drag(v, p[0], p[1], p[0] + 60, p[1] + 80);
        float[] mine = v.getQuad();
        assertTrue("góc trên-trái phải theo tay", mine[0] > q[0] + 5 && mine[1] > q[1] + 5);
        held.countDown();
        Fx.spin(1500);
        org.junit.Assert.assertArrayEquals("tìm mép xong đã giật mất khung người dùng vừa kéo", mine, v.getQuad(), 0.01f);
        // kết quả tìm mép vẫn được giữ: bấm "Tự động cắt" lần nữa thì dùng ngay
        Fx.clickText(c.get(), "Tự động cắt");
        float[] auto = v.getQuad();
        assertTrue("bấm lại Tự động cắt: dùng khung vừa tìm được", Math.abs(auto[0] - mine[0]) > 5 || Math.abs(auto[1] - mine[1]) > 5);
        c.pause().stop().destroy();
    }

    // ------------------------------------------------------------------ màn hình bị dựng lại khi đang xuất file

    @Test
    public void savePdfResultSurvivesRecreation() throws Exception {
        Fx.Docs prov = Fx.docs(app);
        DocStore.Doc d = Fx.doc(app, 2);
        ActivityController<DocumentActivity> c = docScreen(d);
        held = Fx.hold(Processor.EXEC, 1);
        File t = new File(prov.dir, "moi.pdf");
        Fx.write(t, new byte[0]);
        Exporter.savePdfTo(c.get(), d, Fx.docUri("moi.pdf"));
        c.recreate();
        held.countDown();
        Fx.waitToast("Đã lưu PDF");
        assertTrue(t.length() > 1000);
        c.pause().stop().destroy();
    }

    @Test
    public void sharePdfChooserSurvivesRecreation() throws Exception {
        DocStore.Doc d = Fx.doc(app, 1);
        ActivityController<DocumentActivity> c = docScreen(d);
        held = Fx.hold(Processor.EXEC, 1);
        Exporter.sharePdf(c.get(), d);
        c.recreate();
        Fx.spin(50);
        assertTrue("màn hình mới phải hiện lại hộp thoại chờ", waiting());
        held.countDown();
        Fx.waitStarted(c.get(), Intent.ACTION_CHOOSER);
        assertFalse("xong thì đóng hộp thoại chờ", waiting());
        c.pause().stop().destroy();
    }

    private static boolean waiting() {
        android.app.Dialog d = org.robolectric.shadows.ShadowDialog.getLatestDialog();
        return d instanceof android.app.ProgressDialog && d.isShowing();
    }

    @Test
    public void shareFinishedWhileAwayWaitsForReturn() throws Exception {
        DocStore.Doc d = Fx.doc(app, 1);
        ActivityController<DocumentActivity> c = docScreen(d);
        held = Fx.hold(Processor.EXEC, 1);
        Exporter.sharePdf(c.get(), d);
        // người dùng rời ứng dụng, việc xong khi màn hình ở nền, rồi màn hình bị thu hồi và dựng lại
        Bundle b = new Bundle();
        c.pause().stop();
        c.saveInstanceState(b);
        held.countDown();
        Fx.spin(600);
        assertNull("không mở bảng chia sẻ khi ứng dụng ở nền", shadowOf(c.get()).peekNextStartedActivity());
        c.destroy();
        ActivityController<DocumentActivity> c2 = Robolectric.buildActivity(DocumentActivity.class, Fx.open(app, DocumentActivity.class, d))
                .create(b).start().restoreInstanceState(b).resume().visible();
        Fx.waitStarted(c2.get(), Intent.ACTION_CHOOSER);
        c2.pause().stop().destroy();
    }

    @Test
    public void wordResultSurvivesRecreationAndCancelLeavesNothing() throws Exception {
        DocStore.Doc d = Fx.doc(app, 1);
        ActivityController<DocumentActivity> c = docScreen(d);
        held = Fx.hold(Processor.EXEC, 1);
        WordExport.share(c.get(), d);
        assertTrue(WordExport.busy(c.get()));
        c.recreate();
        Fx.spin(50);
        assertTrue(WordExport.busy(c.get()));
        assertTrue(waiting());
        held.countDown();
        Fx.waitStarted(c.get(), Intent.ACTION_CHOOSER);
        assertFalse(WordExport.busy(c.get()));
        c.pause().stop().destroy();

        // huỷ giữa chừng khi lưu vào máy: dọn file rỗng bộ chọn vừa tạo, không báo "đã lưu"
        Fx.reset();
        Fx.Docs prov = Fx.docs(app);
        File t = new File(prov.dir, "moi.docx");
        Fx.write(t, new byte[0]);
        ActivityController<DocumentActivity> c2 = docScreen(d);
        held = Fx.hold(Processor.EXEC, 1);
        WordExport.saveTo(c2.get(), d, Fx.docUri("moi.docx"));
        android.app.ProgressDialog pd = (android.app.ProgressDialog) org.robolectric.shadows.ShadowDialog.getLatestDialog();
        pd.getButton(android.content.DialogInterface.BUTTON_NEGATIVE).performClick();
        held.countDown();
        final File ft = t;
        Fx.until("dọn file rỗng", new Callable<Boolean>() {
            @Override
            public Boolean call() {
                return !ft.exists();
            }
        });
        Fx.spin(50);
        assertFalse(Fx.toasted("Đã lưu"));
        assertFalse(WordExport.busy(c2.get()));
        c2.pause().stop().destroy();
    }

    @Test
    public void closedScreenStopsWaitingForItsExport() throws Exception {
        DocStore.Doc d = Fx.doc(app, 1);
        ActivityController<DocumentActivity> c = docScreen(d);
        held = Fx.hold(Processor.EXEC, 1);
        Exporter.sharePdf(c.get(), d);
        c.get().finish();
        c.pause().stop().destroy();
        held.countDown();
        Fx.spin(300);
        // mở lại tài liệu sau đó: bảng chia sẻ của lần trước không được tự bật lên
        ActivityController<DocumentActivity> c2 = docScreen(d);
        Fx.spin(300);
        assertNull(shadowOf(c2.get()).peekNextStartedActivity());
        // và lần xuất mới vẫn chạy (đồng hồ của Robolectric đứng yên: qua khoảng chặn chạm đúp phải tự đẩy tới)
        org.robolectric.shadows.ShadowSystemClock.advanceBy(java.time.Duration.ofSeconds(2));
        Exporter.sharePdf(c2.get(), d);
        Fx.waitStarted(c2.get(), Intent.ACTION_CHOOSER);
        c2.pause().stop().destroy();
    }

    // ------------------------------------------------------------------ nhập ảnh

    @Test
    public void sharedImportSurvivesRecreation() throws Exception {
        Fx.Docs prov = Fx.docs(app);
        ArrayList<Uri> uris = new ArrayList<>();
        for (int i = 0; i < 2; i++) {
            File f = Fx.jpeg(app, "x" + i + ".jpg", 400, 560, i);
            assertTrue(f.renameTo(new File(prov.dir, "anh" + i + ".jpg")));
            uris.add(Fx.docUri("anh" + i + ".jpg"));
        }
        Intent send = new Intent(app, MainActivity.class);
        send.setAction(Intent.ACTION_SEND_MULTIPLE);
        send.setType("image/jpeg");
        send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
        held = Fx.hold(Processor.IO, 2);
        ActivityController<MainActivity> c = Robolectric.buildActivity(MainActivity.class, send).setup();
        c.recreate();
        held.countDown();
        Fx.waitStarted(c.get(), "EditorActivity");
        Fx.spin(100);
        int docs = 0;
        for (File f : DocStore.root(app).listFiles()) if (new File(f, "doc.json").exists()) docs++;
        assertEquals("nhập một lần, không thêm tài liệu thứ hai", 1, docs);
        c.pause().stop().destroy();
    }
}
