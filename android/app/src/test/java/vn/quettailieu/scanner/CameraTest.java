package vn.quettailieu.scanner;

import android.app.Activity;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;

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
import java.lang.reflect.Method;
import java.util.concurrent.CountDownLatch;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

/** Màn hình chụp: nhập ảnh, ảnh vừa chụp khi bị xen ngang, hết dung lượng (không cần máy ảnh thật). */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class CameraTest {
    private static final int REQ_PICK = 14;
    private Context app;
    private Fx.Docs prov;
    private CountDownLatch held;

    @Before
    public void setUp() throws Exception {
        app = RuntimeEnvironment.getApplication();
        Fx.reset();
        prov = Fx.docs(app);
    }

    @After
    public void tearDown() throws Exception {
        if (held != null) held.countDown();
        Fx.spin(50);
    }

    private Intent picked(int n) throws Exception {
        ClipData cd = null;
        for (int i = 0; i < n; i++) {
            assertTrue(Fx.jpeg(app, "x.jpg", 400, 560, i).renameTo(new File(prov.dir, "anh" + i + ".jpg")));
            Uri u = Fx.docUri("anh" + i + ".jpg");
            if (cd == null) cd = ClipData.newRawUri("", u);
            else cd.addItem(new ClipData.Item(u));
        }
        Intent r = new Intent();
        r.setClipData(cd);
        return r;
    }

    private static int cacheJpegs(Context c) {
        return Fx.countSuffix(c.getCacheDir(), ".jpg");
    }

    @Test
    public void importSurvivesRecreation() throws Exception {
        ActivityController<CameraActivity> c = Robolectric.buildActivity(CameraActivity.class).setup();
        Intent r = picked(2);
        held = Fx.hold(Processor.IO, 2);
        c.get().onActivityResult(REQ_PICK, Activity.RESULT_OK, r);
        c.recreate();
        held.countDown();
        Intent e = Fx.waitStarted(c.get(), "EditorActivity");
        assertEquals(2, DocStore.open(app, e.getStringExtra("doc")).pages.size());
        c.pause().stop().destroy();
    }

    @Test
    public void importThatCannotBeSavedLeavesNothingBehind() throws Exception {
        DocStore.Doc d = Fx.doc(app, 1);
        d.header = new Edits.Header();
        d.header.pageNum = true;
        DocStore.write(d);
        ActivityController<CameraActivity> c = Robolectric.buildActivity(CameraActivity.class, Fx.open(app, CameraActivity.class, d)).setup();
        Intent r = picked(2);
        int before = cacheJpegs(app);
        File b = Fx.block(d);
        c.get().onActivityResult(REQ_PICK, Activity.RESULT_OK, r);
        Fx.waitToast("Lỗi lưu ảnh");
        Fx.spin(50);
        assertEquals("trang không lưu được thì không giữ trong bộ nhớ như đã có", 1, d.pages.size());
        assertTrue("số trang in trên trang cũ: " + d.pages.get(0).hdr, d.pages.get(0).hdr.endsWith("1/1"));
        assertEquals("ảnh gốc của trang không lưu được", 1, Fx.countSuffix(d.dir, "_src.jpg"));
        assertEquals("ảnh tạm", before, cacheJpegs(app));
        for (Intent i; (i = shadowOf(c.get()).getNextStartedActivity()) != null; ) {
            assertFalse("không có trang nào để mở", String.valueOf(i.getComponent()).contains("EditorActivity"));
        }
        Fx.unblock(b);
        c.pause().stop().destroy();
    }

    /** Vừa bấm chụp thì có cuộc gọi tới: ảnh chụp xong lúc màn hình không ở trước phải còn đó khi quay lại. */
    @Test
    public void photoTakenWhileInterruptedIsNotLost() throws Exception {
        ActivityController<CameraActivity> c = Robolectric.buildActivity(CameraActivity.class).setup();
        File shot = Fx.jpeg(app, "chup.jpg", 620, 877, 1);
        c.pause();
        Method m = CameraActivity.class.getDeclaredMethod("onCaptured", File.class, double.class);
        m.setAccessible(true);
        m.invoke(c.get(), shot, -1.0);
        Fx.spin(200);
        assertTrue("ảnh vừa chụp bị xoá", shot.exists());
        c.resume();
        Intent i = Fx.waitStarted(c.get(), "CropActivity");
        assertEquals(shot.getPath(), i.getStringExtra(CropActivity.EXTRA_PATH));
        c.pause().stop().destroy();
    }

    @Test
    public void undoLastShotNeedsTheListSaved() throws Exception {
        DocStore.Doc d = Fx.doc(app, 1);
        app.getSharedPreferences(Exporter.PREFS, 0).edit().putBoolean("batch", true).apply();
        ActivityController<CameraActivity> c = Robolectric.buildActivity(CameraActivity.class, Fx.open(app, CameraActivity.class, d)).setup();
        c.get().onActivityResult(REQ_PICK, Activity.RESULT_OK, picked(1));
        Fx.waitStarted(c.get(), "EditorActivity");
        assertEquals(2, d.pages.size());
        Bundle s = new Bundle();
        c.saveInstanceState(s);
        assertEquals(1, s.getStringArrayList("session").size());
        File b = Fx.block(d);
        Method m = CameraActivity.class.getDeclaredMethod("undoLast");
        m.setAccessible(true);
        m.invoke(c.get());
        assertTrue(Fx.toasted("Không bỏ được trang"));
        assertEquals(2, d.pages.size());
        Fx.unblock(b);
        m.invoke(c.get());
        assertEquals(1, d.pages.size());
        c.pause().stop().destroy();
    }
}
