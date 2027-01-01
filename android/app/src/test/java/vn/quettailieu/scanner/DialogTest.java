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
        rawTap(w, v, afterMs);
        Fx.spin(20);
    }

    /** Như tap() nhưng không cho luồng chính làm việc đang xếp hàng nào, trước cũng như sau cú chạm. */
    private static void rawTap(Window w, View v, int afterMs) {
        ShadowSystemClock.advanceBy(Duration.ofMillis(afterMs));
        int[] at = new int[2];
        v.getLocationInWindow(at);
        long t = android.os.SystemClock.uptimeMillis();
        for (int act : new int[]{MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP}) {
            MotionEvent e = MotionEvent.obtain(t, t, act, at[0] + v.getWidth() / 2f, at[1] + v.getHeight() / 2f, 0);
            w.getCallback().dispatchTouchEvent(e);
            e.recycle();
        }
    }

    private static int[] countClicks(View v) {
        final int[] got = new int[1];
        v.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View x) {
                got[0]++;
            }
        });
        return got;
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

    /**
     * Chạm đúp "Xoá" trong bảng chọn của một tài liệu ở trang chủ: hệ thống giao cú chạm cho luồng chính TRƯỚC các việc đang
     * xếp hàng, nên lần chạm thứ hai tới khi bảng chọn đã đóng mà thông báo đóng chưa chạy và cửa sổ câu hỏi chưa dựng xong —
     * nó mở luôn tài liệu nằm dưới, câu hỏi bị bỏ lại ở trang chủ (máy ảo API 29).
     */
    @Test
    public void secondTapWhileTheNextDialogIsStillBeingBuilt() throws Exception {
        final ActivityController<DocumentActivity> c = docScreen(Fx.doc(app, 2));
        View target = Fx.byDesc(c.get(), "Quay lại");
        int[] got = countClicks(target);
        Ui.menu(c.get(), "Chọn", new String[]{"Một", "Xoá"}, new Ui.Cb<Integer>() {
            @Override
            public void done(Integer which) {
                Ui.confirm(c.get(), "Xoá tài liệu?", null, "Xoá", new Runnable() {
                    @Override
                    public void run() {
                    }
                });
            }
        });
        ShadowSystemClock.advanceBy(Duration.ofSeconds(1));
        android.app.AlertDialog menu = Fx.dialog();
        menu.getListView().performItemClick(null, 1, 1);
        android.app.AlertDialog ask = Fx.dialog();
        assertTrue("câu hỏi phải hiện", ask != menu && ask.isShowing() && !menu.isShowing());
        rawTap(c.get().getWindow(), target, 90);
        Fx.spin(20);
        assertEquals("lần chạm thứ hai lọt xuống màn hình bên dưới câu hỏi vừa hiện", 0, got[0]);
        assertTrue(ask.isShowing());
        ask.dismiss();
        Fx.spin(20);
        tap(c.get().getWindow(), target, 600);
        assertEquals("đóng câu hỏi rồi chạm thì phải nhận", 1, got[0]);
        c.pause().stop().destroy();
    }

    /** Mục chọn làm một việc nặng trên luồng chính rồi hộp thoại đóng: lần chạm thứ hai tới trước thông báo đóng. */
    @Test
    public void secondTapBeforeTheCloseNoticeRuns() throws Exception {
        ActivityController<DocumentActivity> c = docScreen(Fx.doc(app, 2));
        View target = Fx.byDesc(c.get(), "Quay lại");
        int[] got = countClicks(target);
        Ui.menu(c.get(), "Chọn", new String[]{"Một", "Hai"}, new Ui.Cb<Integer>() {
            @Override
            public void done(Integer which) {
            }
        });
        ShadowSystemClock.advanceBy(Duration.ofSeconds(1));
        Fx.dialog().getListView().performItemClick(null, 0, 0);
        rawTap(c.get().getWindow(), target, 120);
        Fx.spin(20);
        assertEquals("lần chạm thứ hai bấm trúng nút bên dưới hộp thoại", 0, got[0]);
        tap(c.get().getWindow(), target, 600);
        assertEquals("chạm bình thường sau đó vẫn nhận", 1, got[0]);
        c.pause().stop().destroy();
    }

    /** Hai hộp thoại chồng nhau: chạm đúp nút của hộp trên thì lần thứ hai không được bấm trúng hộp dưới. */
    @Test
    public void secondTapOnTheTopDialogDoesNotReachTheOneBelow() throws Exception {
        ActivityController<DocumentActivity> c = docScreen(Fx.doc(app, 1));
        Runnable none = new Runnable() {
            @Override
            public void run() {
            }
        };
        Ui.confirm(c.get(), "Dưới", null, "Được", none);
        android.app.AlertDialog below = Fx.dialog();
        Fx.spin(20);
        int[] got = countClicks(below.getButton(DialogInterface.BUTTON_POSITIVE));
        ShadowSystemClock.advanceBy(Duration.ofSeconds(1));
        Ui.confirm(c.get(), "Trên", null, "Được", none);
        android.app.AlertDialog top = Fx.dialog();
        assertTrue(top != below);
        Fx.spin(20);
        ShadowSystemClock.advanceBy(Duration.ofSeconds(1));
        top.getButton(DialogInterface.BUTTON_POSITIVE).performClick();
        Fx.spin(20);
        assertFalse(top.isShowing());
        tap(below.getWindow(), below.getButton(DialogInterface.BUTTON_POSITIVE), 120);
        assertEquals("lần chạm thứ hai bấm trúng nút của hộp thoại bên dưới", 0, got[0]);
        tap(below.getWindow(), below.getButton(DialogInterface.BUTTON_POSITIVE), 600);
        assertEquals("chạm bình thường sau đó vẫn nhận", 1, got[0]);
        below.dismiss();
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
