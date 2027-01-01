package vn.quettailieu.scanner;

import android.app.Activity;
import android.content.Context;
import android.content.DialogInterface;
import android.view.MotionEvent;
import android.view.View;
import android.view.Window;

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
import org.robolectric.shadows.ShadowDialog;
import org.robolectric.shadows.ShadowSystemClock;

import java.time.Duration;
import java.util.concurrent.CountDownLatch;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/** Chạm đúp quanh hộp thoại: lần chạm thứ hai không được làm thêm việc gì ở màn hình bên dưới hay ở hộp thoại vừa hiện ra. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class DialogTest {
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

    private ActivityController<DocumentActivity> docScreen(DocStore.Doc d) throws Exception {
        ActivityController<DocumentActivity> c = Robolectric.buildActivity(DocumentActivity.class, Fx.open(app, DocumentActivity.class, d)).setup();
        Fx.spin(50);
        return c;
    }

    /** Chạm vào giữa v, `afterMs` sau mốc trước đó. */
    private static void tap(Window w, View v, int afterMs) throws Exception {
        ShadowSystemClock.advanceBy(Duration.ofMillis(afterMs));
        int[] at = new int[2];
        v.getLocationInWindow(at);
        long t = android.os.SystemClock.uptimeMillis();
        for (int act : new int[]{MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP}) {
            MotionEvent e = MotionEvent.obtain(t, t, act, at[0] + v.getWidth() / 2f, at[1] + v.getHeight() / 2f, 0);
            w.getCallback().dispatchTouchEvent(e);
            e.recycle();
        }
        Fx.spin(20);
    }

    @Test
    public void secondTapOnADialogItemDoesNotReachTheScreenBelow() throws Exception {
        ActivityController<DocumentActivity> c = docScreen(Fx.doc(app, 2));
        final int[] got = new int[1];
        View target = Fx.byDesc(c.get(), "Quay lại");
        target.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                got[0]++;
            }
        });
        Ui.menu(c.get(), "Chọn", new String[]{"Một", "Hai"}, new Ui.Cb<Integer>() {
            @Override
            public void done(Integer which) {
            }
        });
        ShadowSystemClock.advanceBy(Duration.ofSeconds(1));
        android.widget.ListView lv = Fx.dialog().getListView();
        lv.performItemClick(null, 0, 0);
        Fx.spin(20);
        tap(c.get().getWindow(), target, 120);
        assertEquals("lần chạm thứ hai bấm trúng nút bên dưới hộp thoại", 0, got[0]);
        tap(c.get().getWindow(), target, 600);
        assertEquals("chạm bình thường sau đó vẫn nhận", 1, got[0]);
        c.pause().stop().destroy();
    }

    @Test
    public void secondTapDoesNotAnswerTheQuestionItJustOpened() throws Exception {
        ActivityController<DocumentActivity> c = docScreen(Fx.doc(app, 1));
        final int[] deleted = new int[1];
        Ui.confirm(c.get(), "Xoá tài liệu?", "Sẽ bị xoá vĩnh viễn.", "Xoá", new Runnable() {
            @Override
            public void run() {
                deleted[0]++;
            }
        });
        android.app.AlertDialog d = Fx.dialog();
        assertNotNull(d);
        Fx.spin(20);
        View ok = d.getButton(DialogInterface.BUTTON_POSITIVE);
        assertTrue("hộp thoại chưa dàn trang", ok.getWidth() > 0);
        tap(d.getWindow(), ok, 150);
        assertEquals("chạm đúp: lần thứ hai đồng ý luôn câu hỏi vừa hiện", 0, deleted[0]);
        assertTrue(d.isShowing());
        tap(d.getWindow(), ok, 600);
        assertEquals("chạm thật thì phải nhận", 1, deleted[0]);
        assertFalse(d.isShowing());
        c.pause().stop().destroy();
    }

    @Test
    public void secondTapDoesNotCancelTheConversionItStarted() throws Exception {
        DocStore.Doc doc = Fx.doc(app, 1);
        ActivityController<DocumentActivity> c = docScreen(doc);
        held = Fx.hold(Processor.EXEC, 1);
        WordExport.share(c.get(), doc);
        android.app.AlertDialog wait = (android.app.AlertDialog) ShadowDialog.getLatestDialog();
        Fx.spin(20);
        View no = wait.getButton(DialogInterface.BUTTON_NEGATIVE);
        assertTrue("hộp thoại chờ chưa dàn trang", no.getWidth() > 0);
        tap(wait.getWindow(), no, 150);
        assertTrue("chạm đúp nút Word: lần thứ hai huỷ luôn việc vừa bắt đầu", wait.isShowing() && WordExport.busy(c.get()));
        held.countDown();
        Fx.waitStarted(c.get(), android.content.Intent.ACTION_CHOOSER);
        c.pause().stop().destroy();
    }

    @Test
    public void doubleTapOpensOneDialog() throws Exception {
        ActivityController<DocumentActivity> c = docScreen(Fx.doc(app, 1));
        int before = ShadowDialog.getShownDialogs().size();
        for (int i = 0; i < 2; i++) {
            ShadowSystemClock.advanceBy(Duration.ofMillis(120));
            Ui.confirm(c.get(), "Hỏi", null, "Được", new Runnable() {
                @Override
                public void run() {
                }
            });
        }
        assertEquals(before + 1, ShadowDialog.getShownDialogs().size());
        c.pause().stop().destroy();
    }
}
