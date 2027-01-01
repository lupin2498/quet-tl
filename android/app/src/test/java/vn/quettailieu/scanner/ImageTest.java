package vn.quettailieu.scanner;

import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.media.ExifInterface;
import android.net.Uri;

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
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.Callable;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** Ảnh vào / ra: hướng EXIF, ảnh hỏng, thiếu trang khi ghép; kích thước giao diện theo Cỡ hiển thị. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class ImageTest {
    private Context app;

    @Before
    public void setUp() throws Exception {
        app = RuntimeEnvironment.getApplication();
        Fx.reset();
    }

    private File exifImage(int orientation) throws Exception {
        // bốn góc bốn màu: trên-trái đỏ, trên-phải lục, dưới-trái lam, dưới-phải vàng
        Bitmap b = Bitmap.createBitmap(80, 40, Bitmap.Config.ARGB_8888);
        for (int y = 0; y < 40; y++) for (int x = 0; x < 80; x++) b.setPixel(x, y, y < 20 ? (x < 40 ? Color.RED : Color.GREEN) : (x < 40 ? Color.BLUE : Color.YELLOW));
        File f = new File(app.getCacheDir(), "exif" + orientation + ".jpg");
        ImageUtil.saveJpeg(b, f, 100);
        ExifInterface ex = new ExifInterface(f.getPath());
        ex.setAttribute(ExifInterface.TAG_ORIENTATION, String.valueOf(orientation));
        ex.saveAttributes();
        return f;
    }

    private static String corners(Bitmap b) {
        int w = b.getWidth(), h = b.getHeight();
        StringBuilder s = new StringBuilder();
        int[][] p = {{w / 8, h / 8}, {w * 7 / 8, h / 8}, {w / 8, h * 7 / 8}, {w * 7 / 8, h * 7 / 8}};
        for (int[] q : p) {
            int c = b.getPixel(q[0], q[1]);
            boolean r = Color.red(c) > 128, g = Color.green(c) > 128, bl = Color.blue(c) > 128;
            s.append(r && g ? 'V' : r ? 'D' : g ? 'L' : bl ? 'B' : '?');
        }
        return s.toString();
    }

    @Test
    public void exifOrientationsIncludingMirrored() throws Exception {
        // thứ tự: trên-trái, trên-phải, dưới-trái, dưới-phải (D đỏ, L lục, B lam, V vàng)
        String[] want = {null, "DLBV", "LDVB", "VBLD", "BVDL", "DBLV", "BDVL", "VLBD", "LVDB"};
        StringBuilder bad = new StringBuilder();
        for (int o = 1; o <= 8; o++) {
            File f = exifImage(o);
            Bitmap b = ImageUtil.decodeOriented(f.getPath(), 1000);
            int[] sz = ImageUtil.orientedSize(f.getPath());
            String got = corners(b);
            if (!got.equals(want[o])) bad.append(" hướng ").append(o).append(": ").append(got).append(" thay vì ").append(want[o]).append(';');
            if (sz[0] != b.getWidth() || sz[1] != b.getHeight()) bad.append(" hướng ").append(o).append(": kích thước ").append(Arrays.toString(sz));
        }
        assertEquals("", bad.toString());
    }

    private static void waitImage(final android.app.Activity a, final File out) throws Exception {
        Fx.until("dựng lại ảnh kết quả hỏng", new Callable<Boolean>() {
            @Override
            public Boolean call() {
                Fx.draw(a);
                return ImageUtil.bounds(out.getPath())[0] > 0;
            }
        });
    }

    @Test
    public void corruptResultImageIsRebuilt() throws Exception {
        DocStore.Doc d = Fx.doc(app, 1);
        File out = d.file(d.pages.get(0).out);
        Fx.write(out, "khong phai anh".getBytes("UTF-8"));
        ActivityController<EditorActivity> c = Robolectric.buildActivity(EditorActivity.class, Fx.open(app, EditorActivity.class, d)).setup();
        waitImage(c.get(), out);
        c.pause().stop().destroy();
    }

    @Test
    public void corruptResultImageIsRebuiltInDocumentScreen() throws Exception {
        DocStore.Doc d = Fx.doc(app, 1);
        File out = d.file(d.pages.get(0).out);
        Fx.write(out, "khong phai anh".getBytes("UTF-8"));
        ActivityController<DocumentActivity> c = Robolectric.buildActivity(DocumentActivity.class, Fx.open(app, DocumentActivity.class, d)).setup();
        waitImage(c.get(), out);
        c.pause().stop().destroy();
    }

    @Test
    public void pageThatNeverRendersIsNotRetriedForever() throws Exception {
        DocStore.Doc d = Fx.doc(app, 1);
        DocStore.Page p = d.pages.get(0);
        Fx.write(d.file(p.out), "hong".getBytes("UTF-8"));
        Fx.write(d.file(p.warp), "hong".getBytes("UTF-8"));
        Fx.write(d.file(p.src), "hong".getBytes("UTF-8"));
        ActivityController<EditorActivity> c = Robolectric.buildActivity(EditorActivity.class, Fx.open(app, EditorActivity.class, d)).setup();
        for (int i = 0; i < 40; i++) {
            Fx.draw(c.get());
            Fx.spin(30);
        }
        assertTrue(org.robolectric.shadows.ShadowToast.getTextOfLatestToast(), Fx.toasted("Lỗi xử lý trang"));
        int n = org.robolectric.shadows.ShadowToast.shownToastCount();
        assertTrue("xử lý lại mãi trang không đọc được: " + n + " thông báo", n <= 2);
        c.pause().stop().destroy();
    }

    @Test
    public void collageNeverDropsAPageSilently() throws Exception {
        DocStore.Doc d = Fx.doc(app, 3);
        List<File> files = Collage.sources(d);
        Fx.write(files.get(1), "hong".getBytes("UTF-8"));
        try {
            Collage.make(app, files, "ghep", 1);
            fail("trang 2 không đọc được mà vẫn báo ghép xong");
        } catch (IOException e) {
            assertTrue(e.getMessage(), e.getMessage().contains("2"));
        }
        // không để lại tài liệu nháp mồ côi
        assertEquals(new ArrayList<String>(), DocStore.orphanDrafts(app));
        assertEquals(1, DocStore.root(app).listFiles().length);
    }

    @Test
    public void unreadableImagesAreReportedTheRestStillOpen() throws Exception {
        Fx.Docs prov = Fx.docs(app);
        ArrayList<Uri> uris = new ArrayList<>();
        for (int i = 0; i < 3; i++) {
            File f = new File(prov.dir, "anh" + i + ".jpg");
            if (i == 1) Fx.write(f, "khong phai anh".getBytes("UTF-8"));
            else assertTrue(Fx.jpeg(app, "x" + i + ".jpg", 400, 560, i).renameTo(f));
            uris.add(Fx.docUri(f.getName()));
        }
        Intent send = new Intent(app, MainActivity.class);
        send.setAction(Intent.ACTION_SEND_MULTIPLE);
        send.setType("image/jpeg");
        send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
        ActivityController<MainActivity> c = Robolectric.buildActivity(MainActivity.class, send).setup();
        Fx.waitStarted(c.get(), "EditorActivity");
        assertTrue(org.robolectric.shadows.ShadowToast.getTextOfLatestToast(), Fx.toasted("1 ảnh không đọc được"));
        for (File f : DocStore.root(app).listFiles()) {
            DocStore.Doc d = DocStore.load(app, f.getName());
            if (d != null) assertEquals(2, d.pages.size());
        }
        c.pause().stop().destroy();
    }

    @Test
    public void sizesFollowDisplaySizeSetting() {
        Robolectric.buildActivity(MainActivity.class).setup();
        int before = Ui.dp(100);
        RuntimeEnvironment.setQualifiers("+xxhdpi");
        Robolectric.buildActivity(MainActivity.class).setup();
        assertEquals("đổi Cỡ hiển thị trong Cài đặt: kích thước theo mật độ mới", 300, Ui.dp(100));
        assertTrue(before != 300);
    }
}
