package vn.quettailieu.scanner;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.view.MotionEvent;
import android.view.View;
import android.widget.FrameLayout;

import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;

import java.util.ArrayList;

import vn.quettailieu.scanner.core.Retouch;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/** Thao tác chạm của các vùng vẽ / kéo: điểm nhấc tay, mẫu gộp trong một sự kiện, nhiều ngón. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class TouchTest {
    private Activity act;
    private FrameLayout host;
    private static final int W = 1000, H = 1400;

    @Before
    public void setUp() {
        act = Robolectric.buildActivity(Activity.class).setup().get();
        Ui.init(act);
        host = new FrameLayout(act);
        act.setContentView(host);
    }

    private <T extends View> T place(T v) {
        host.addView(v, new FrameLayout.LayoutParams(W, H));
        v.measure(View.MeasureSpec.makeMeasureSpec(W, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(H, View.MeasureSpec.EXACTLY));
        v.layout(0, 0, W, H);
        return v;
    }

    private static Bitmap page() {
        Bitmap b = Bitmap.createBitmap(700, 1000, Bitmap.Config.ARGB_8888);
        b.eraseColor(Color.WHITE);
        return b;
    }

    private long t0 = 1000;

    private void send(View v, int action, float... xy) {
        MotionEvent e = MotionEvent.obtain(t0, t0 += 16, action, xy[0], xy[1], 0);
        v.dispatchTouchEvent(e);
        e.recycle();
    }

    private void sendPointers(View v, int action, int[] ids, float[] xy) {
        int n = ids.length;
        MotionEvent.PointerProperties[] pp = new MotionEvent.PointerProperties[n];
        MotionEvent.PointerCoords[] pc = new MotionEvent.PointerCoords[n];
        for (int i = 0; i < n; i++) {
            pp[i] = new MotionEvent.PointerProperties();
            pp[i].id = ids[i];
            pp[i].toolType = MotionEvent.TOOL_TYPE_FINGER;
            pc[i] = new MotionEvent.PointerCoords();
            pc[i].x = xy[2 * i];
            pc[i].y = xy[2 * i + 1];
            pc[i].pressure = 1;
            pc[i].size = 1;
        }
        MotionEvent e = MotionEvent.obtain(t0, t0 += 16, action, n, pp, pc, 0, 0, 1, 1, 0, 0, 0, 0);
        v.dispatchTouchEvent(e);
        e.recycle();
    }

    private float[] screenOf(PageCanvasView v, float u, float w) {
        float[] p = new float[2];
        v.toScreen(u * v.imageW(), w * v.imageH(), p);
        return p;
    }

    private EraseView eraseView(final ArrayList<Retouch.Op> got) {
        EraseView v = place(new EraseView(act));
        v.setImage(page(), 0);
        v.setListener(new EraseView.Listener() {
            @Override
            public void onOp(Retouch.Op op) {
                got.add(op);
            }
        });
        return v;
    }

    @Test
    public void rectReachesLiftPoint() {
        ArrayList<Retouch.Op> got = new ArrayList<>();
        EraseView v = eraseView(got);
        v.setTool(Retouch.RECT);
        float[] a = screenOf(v, 0.2f, 0.2f), m = screenOf(v, 0.5f, 0.5f), b = screenOf(v, 0.8f, 0.7f);
        send(v, MotionEvent.ACTION_DOWN, a);
        send(v, MotionEvent.ACTION_MOVE, m);
        send(v, MotionEvent.ACTION_UP, b);
        assertEquals(1, got.size());
        float[] p = got.get(0).pts;
        assertEquals(0.8f, p[4], 0.005f);
        assertEquals(0.7f, p[5], 0.005f);
    }

    @Test
    public void rectWithoutAnyMove() {
        ArrayList<Retouch.Op> got = new ArrayList<>();
        EraseView v = eraseView(got);
        v.setTool(Retouch.RECT);
        send(v, MotionEvent.ACTION_DOWN, screenOf(v, 0.2f, 0.2f));
        send(v, MotionEvent.ACTION_UP, screenOf(v, 0.8f, 0.7f));
        assertEquals(1, got.size());
        assertEquals(0.8f, got.get(0).pts[4], 0.005f);
    }

    @Test
    public void penKeepsBatchedSamplesAndLiftPoint() {
        ArrayList<Retouch.Op> got = new ArrayList<>();
        EraseView v = eraseView(got);
        v.setTool(Retouch.PEN);
        send(v, MotionEvent.ACTION_DOWN, screenOf(v, 0.1f, 0.1f));
        // một sự kiện gộp ba mẫu: hai mẫu giữa hai khung hình + mẫu mới nhất
        float[] h1 = screenOf(v, 0.2f, 0.3f), h2 = screenOf(v, 0.3f, 0.1f), cur = screenOf(v, 0.4f, 0.3f);
        MotionEvent e = MotionEvent.obtain(t0, t0 += 5, MotionEvent.ACTION_MOVE, h1[0], h1[1], 0);
        e.addBatch(t0 += 5, h2[0], h2[1], 1, 1, 0);
        e.addBatch(t0 += 5, cur[0], cur[1], 1, 1, 0);
        assertEquals(2, e.getHistorySize());
        v.dispatchTouchEvent(e);
        e.recycle();
        send(v, MotionEvent.ACTION_UP, screenOf(v, 0.5f, 0.1f));
        assertEquals(1, got.size());
        float[] p = got.get(0).pts;
        assertEquals("điểm của nét: xuống, hai mẫu gộp, mẫu mới nhất, nhấc tay", 5, p.length / 2);
        assertEquals(0.2f, p[2], 0.005f);
        assertEquals(0.3f, p[3], 0.005f);
        assertEquals(0.3f, p[4], 0.005f);
        assertEquals(0.1f, p[5], 0.005f);
        assertEquals(0.5f, p[8], 0.005f);
    }

    @Test
    public void tapStaysOnePoint() {
        ArrayList<Retouch.Op> got = new ArrayList<>();
        EraseView v = eraseView(got);
        v.setTool(Retouch.PEN);
        send(v, MotionEvent.ACTION_DOWN, screenOf(v, 0.4f, 0.4f));
        send(v, MotionEvent.ACTION_UP, screenOf(v, 0.4f, 0.4f));
        assertEquals(1, got.size());
        assertEquals(1, got.get(0).pts.length / 2);
    }

    @Test
    public void cancelDropsStroke() {
        ArrayList<Retouch.Op> got = new ArrayList<>();
        EraseView v = eraseView(got);
        v.setTool(Retouch.PEN);
        send(v, MotionEvent.ACTION_DOWN, screenOf(v, 0.4f, 0.4f));
        send(v, MotionEvent.ACTION_MOVE, screenOf(v, 0.5f, 0.4f));
        send(v, MotionEvent.ACTION_CANCEL, screenOf(v, 0.9f, 0.4f));
        assertEquals(0, got.size());
    }

    // ------------------------------------------------------------------ Đánh dấu

    private int before, changed, tapped;

    private MarkView markView() {
        MarkView v = place(new MarkView(act));
        v.setRender(new MarkRender(act.getCacheDir()));
        v.setImage(page(), 0);
        before = changed = tapped = 0;
        v.setListener(new MarkView.Listener() {
            @Override
            public void onBeforeChange() {
                before++;
            }

            @Override
            public void onChanged() {
                changed++;
            }

            @Override
            public void onSelected(int index) {
            }

            @Override
            public void onTapSelected(int index) {
                tapped++;
            }
        });
        return v;
    }

    private static Edits.Mark text(String s) {
        Edits.Mark m = new Edits.Mark();
        m.type = Edits.Mark.TEXT;
        m.text = s;
        m.color = 0xFF1A1A1A;
        m.size = 0.06f;
        m.x = 0.5f;
        m.y = 0.5f;
        return m;
    }

    @Test
    public void dragMarkReachesLiftPoint() {
        MarkView v = markView();
        v.setTool(MarkView.T_MOVE);
        v.marks.add(text("Mẫu chữ"));
        send(v, MotionEvent.ACTION_DOWN, screenOf(v, 0.5f, 0.5f));
        send(v, MotionEvent.ACTION_MOVE, screenOf(v, 0.55f, 0.6f));
        send(v, MotionEvent.ACTION_UP, screenOf(v, 0.7f, 0.8f));
        assertEquals(0.7f, v.marks.get(0).x, 0.005f);
        assertEquals(0.8f, v.marks.get(0).y, 0.005f);
        assertEquals(1, before);
        assertEquals(1, changed);
    }

    @Test
    public void secondFingerRestoresDraggedMark() {
        MarkView v = markView();
        v.setTool(MarkView.T_MOVE);
        v.marks.add(text("Mẫu chữ"));
        float[] a = screenOf(v, 0.5f, 0.5f), b = screenOf(v, 0.55f, 0.55f), c = screenOf(v, 0.8f, 0.8f);
        sendPointers(v, MotionEvent.ACTION_DOWN, new int[]{0}, a);
        sendPointers(v, MotionEvent.ACTION_MOVE, new int[]{0}, b);
        sendPointers(v, MotionEvent.ACTION_POINTER_DOWN | (1 << MotionEvent.ACTION_POINTER_INDEX_SHIFT), new int[]{0, 1}, new float[]{b[0], b[1], c[0], c[1]});
        sendPointers(v, MotionEvent.ACTION_POINTER_UP | (1 << MotionEvent.ACTION_POINTER_INDEX_SHIFT), new int[]{0, 1}, new float[]{b[0], b[1], c[0], c[1]});
        sendPointers(v, MotionEvent.ACTION_UP, new int[]{0}, b);
        assertEquals("đặt thêm ngón thứ hai để phóng to: mục đang kéo dở trở về chỗ cũ", 0.5f, v.marks.get(0).x, 1e-4f);
        assertEquals(0.5f, v.marks.get(0).y, 1e-4f);
        assertEquals("không để lại bước hoàn tác", 0, before);
    }

    @Test
    public void markDraggedBackToItsPlaceIsNoChange() {
        MarkView v = markView();
        v.setTool(MarkView.T_MOVE);
        v.marks.add(text("Mẫu chữ"));
        send(v, MotionEvent.ACTION_DOWN, screenOf(v, 0.5f, 0.5f));
        send(v, MotionEvent.ACTION_MOVE, screenOf(v, 0.7f, 0.6f));
        send(v, MotionEvent.ACTION_MOVE, screenOf(v, 0.5f, 0.5f));
        send(v, MotionEvent.ACTION_UP, screenOf(v, 0.5f, 0.5f));
        assertEquals(0.5f, v.marks.get(0).x, 0f);
        assertEquals("kéo rồi trả đúng chỗ cũ không phải một thay đổi", 0, before);
        assertEquals("không phải cú chạm mở hộp thoại sửa chữ", 0, tapped);
    }

    @Test
    public void tapOnSelectedMarkEdits() {
        MarkView v = markView();
        v.setTool(MarkView.T_MOVE);
        v.marks.add(text("Mẫu chữ"));
        for (int i = 0; i < 2; i++) {
            send(v, MotionEvent.ACTION_DOWN, screenOf(v, 0.5f, 0.5f));
            send(v, MotionEvent.ACTION_UP, screenOf(v, 0.5f, 0.5f));
        }
        assertEquals(1, tapped);
        assertEquals(0, before);
    }

    @Test
    public void slidingOffDeleteHandleChangesNothing() {
        MarkView v = markView();
        v.setTool(MarkView.T_MOVE);
        v.marks.add(text("Mẫu chữ dài hơn"));
        send(v, MotionEvent.ACTION_DOWN, screenOf(v, 0.5f, 0.5f));
        send(v, MotionEvent.ACTION_UP, screenOf(v, 0.5f, 0.5f));
        // tìm nút xoá: góc trên-trái của khung chọn
        float[] b = new MarkRender(act.getCacheDir()).textBlock(v.marks.get(0), v.imageW());
        float[] p = new float[2];
        v.toScreen(0.5f * v.imageW() - b[0] / 2f, 0.5f * v.imageH() - b[1] / 2f, p);
        float x = p[0] - Ui.dp(4), y = p[1] - Ui.dp(4);
        send(v, MotionEvent.ACTION_DOWN, x, y);
        send(v, MotionEvent.ACTION_MOVE, x - 60, y - 60);
        send(v, MotionEvent.ACTION_MOVE, x - 120, y - 120);
        send(v, MotionEvent.ACTION_UP, x - 120, y - 120);
        assertEquals(1, v.marks.size());
        assertEquals("trượt khỏi nút xoá: không có gì đổi nên không được thêm bước hoàn tác", 0, before);
    }

    // ------------------------------------------------------------------ Khung cắt

    private int byUser;

    private CropView cropView() {
        CropView v = place(new CropView(act));
        v.setImage(page(), 700, 1000);
        v.setQuad(new float[]{100, 100, 600, 100, 600, 900, 100, 900}, false);
        byUser = 0;
        v.setListener(new CropView.Listener() {
            @Override
            public void onQuadChanged(boolean u) {
                if (u) byUser++;
            }
        });
        return v;
    }

    /** Kéo góc sát mép màn hình vào trong trùng với cử chỉ vuốt "Quay lại": phải báo cho hệ thống biết chỗ đó là tay cầm. */
    @Test
    public void handlesNearScreenEdgeAreExcludedFromBackGesture() throws Exception {
        CropView v = cropView();
        v.setQuad(new float[]{0, 0, 700, 0, 700, 1000, 0, 1000}, false);
        java.util.List<?> rects = (java.util.List<?>) View.class.getMethod("getSystemGestureExclusionRects").invoke(v);
        float[] tl = cropScreen(v, 0, 0), br = cropScreen(v, 700, 1000);
        boolean a = false, b = false;
        int left = 0;
        for (Object o : rects) {
            android.graphics.Rect r = (android.graphics.Rect) o;
            a |= r.contains((int) tl[0], (int) tl[1]);
            b |= r.contains((int) br[0], (int) br[1]);
            if (r.left == 0) left += r.height();
        }
        assertTrue("góc trên-trái", a);
        assertTrue("góc dưới-phải", b);
        assertTrue("mỗi mép tối đa 200 dp, đang là " + left, left <= Ui.dp(200));
        v.setQuad(new float[]{300, 300, 400, 300, 400, 700, 300, 700}, false);
        assertEquals("tay cầm ở giữa trang: trả lại mép màn hình cho hệ thống", 0, ((java.util.List<?>) View.class.getMethod("getSystemGestureExclusionRects").invoke(v)).size());
    }

    private float[] cropScreen(CropView v, float x, float y) {
        float pad = Ui.dpf(22);
        float s = Math.min((W - 2 * pad) / 700f, (H - 2 * pad) / 1000f);
        return new float[]{(W - 700 * s) / 2f + x * s, (H - 1000 * s) / 2f + y * s};
    }

    @Test
    public void cropCornerReachesLiftPoint() {
        CropView v = cropView();
        send(v, MotionEvent.ACTION_DOWN, cropScreen(v, 100, 100));
        send(v, MotionEvent.ACTION_MOVE, cropScreen(v, 130, 140));
        send(v, MotionEvent.ACTION_UP, cropScreen(v, 200, 220));
        assertEquals(200f, v.getQuad()[0], 2f);
        assertEquals(220f, v.getQuad()[1], 2f);
        assertTrue(byUser > 0);
    }

    @Test
    public void cropTapOnHandleIsNotAChange() {
        CropView v = cropView();
        send(v, MotionEvent.ACTION_DOWN, cropScreen(v, 105, 104));
        send(v, MotionEvent.ACTION_UP, cropScreen(v, 105, 104));
        assertEquals("chạm vào góc rồi nhấc: không được tính là người dùng đã kéo", 0, byUser);
        assertEquals(100f, v.getQuad()[0], 1e-3f);
    }

    @Test
    public void cropCancelKeepsLastDraggedPoint() {
        CropView v = cropView();
        send(v, MotionEvent.ACTION_DOWN, cropScreen(v, 100, 100));
        send(v, MotionEvent.ACTION_MOVE, cropScreen(v, 130, 140));
        send(v, MotionEvent.ACTION_CANCEL, cropScreen(v, 400, 500));
        assertEquals(130f, v.getQuad()[0], 2f);
    }

    // ------------------------------------------------------------------ Khung ký tên

    private MarkupActivity.SignPadView signPad() {
        MarkupActivity.SignPadView v = new MarkupActivity.SignPadView(act);
        host.addView(v, new FrameLayout.LayoutParams(W, 600));
        v.measure(View.MeasureSpec.makeMeasureSpec(W, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(600, View.MeasureSpec.EXACTLY));
        v.layout(0, 0, W, 600);
        return v;
    }

    @Test
    public void palmDoesNotDrawIntoSignature() {
        MarkupActivity.SignPadView v = signPad();
        // ngón ký (id 0) viết ở góc trên-trái; lòng bàn tay (id 1) đặt xuống góc dưới-phải khi đang ký
        sendPointers(v, MotionEvent.ACTION_DOWN, new int[]{0}, new float[]{100, 100});
        sendPointers(v, MotionEvent.ACTION_MOVE, new int[]{0}, new float[]{200, 150});
        sendPointers(v, MotionEvent.ACTION_POINTER_DOWN | (1 << MotionEvent.ACTION_POINTER_INDEX_SHIFT), new int[]{0, 1}, new float[]{200, 150, 900, 560});
        sendPointers(v, MotionEvent.ACTION_MOVE, new int[]{0, 1}, new float[]{300, 100, 900, 560});
        sendPointers(v, MotionEvent.ACTION_POINTER_UP, new int[]{0, 1}, new float[]{300, 100, 900, 560});
        sendPointers(v, MotionEvent.ACTION_MOVE, new int[]{1}, new float[]{901, 561});
        sendPointers(v, MotionEvent.ACTION_UP, new int[]{1}, new float[]{901, 561});
        Bitmap b = v.export();
        assertNotNull(b);
        assertTrue("nét ký nhảy sang chỗ lòng bàn tay: ảnh chữ ký " + b.getWidth() + "x" + b.getHeight(), b.getWidth() < 300 && b.getHeight() < 200);
    }

    /** Lòng bàn tay tì xuống khung TRƯỚC rồi mới ký: ngón chạm sau vẫn ký được, chấm của lòng bàn tay không nằm trong chữ ký. */
    @Test
    public void palmRestingFirstDoesNotBlockSigning() {
        MarkupActivity.SignPadView v = signPad();
        int down1 = MotionEvent.ACTION_POINTER_DOWN | (1 << MotionEvent.ACTION_POINTER_INDEX_SHIFT);
        int up1 = MotionEvent.ACTION_POINTER_UP | (1 << MotionEvent.ACTION_POINTER_INDEX_SHIFT);
        int[] both = {0, 1};
        sendPointers(v, MotionEvent.ACTION_DOWN, new int[]{0}, new float[]{900, 560});
        sendPointers(v, down1, both, new float[]{900, 560, 100, 100});
        sendPointers(v, MotionEvent.ACTION_MOVE, both, new float[]{902, 561, 160, 130});
        sendPointers(v, MotionEvent.ACTION_MOVE, both, new float[]{901, 562, 300, 200});
        sendPointers(v, up1, both, new float[]{901, 562, 300, 200});
        // nét thứ hai trong lúc lòng bàn tay vẫn tì
        sendPointers(v, down1, both, new float[]{901, 562, 320, 100});
        sendPointers(v, MotionEvent.ACTION_MOVE, both, new float[]{901, 562, 360, 220});
        sendPointers(v, up1, both, new float[]{901, 562, 360, 220});
        sendPointers(v, MotionEvent.ACTION_UP, new int[]{0}, new float[]{901, 562});
        Bitmap b = v.export();
        assertNotNull("tì tay trước khi ký: không ký được nét nào", b);
        String s = "ảnh chữ ký " + b.getWidth() + "x" + b.getHeight();
        assertTrue("tì tay trước khi ký: " + s, b.getWidth() > 230 && b.getWidth() < 330 && b.getHeight() > 100 && b.getHeight() < 200);
    }

    /** Ngón ký đặt xuống trước, lòng bàn tay chạm theo ngay khi ngón ký chưa kịp di chuyển: vẫn là ngón ký vẽ. */
    @Test
    public void palmLandingBeforeFirstMoveDoesNotStealStroke() {
        MarkupActivity.SignPadView v = signPad();
        int[] both = {0, 1};
        sendPointers(v, MotionEvent.ACTION_DOWN, new int[]{0}, new float[]{100, 100});
        sendPointers(v, MotionEvent.ACTION_POINTER_DOWN | (1 << MotionEvent.ACTION_POINTER_INDEX_SHIFT), both, new float[]{100, 100, 900, 560});
        sendPointers(v, MotionEvent.ACTION_MOVE, both, new float[]{300, 200, 901, 561});
        sendPointers(v, MotionEvent.ACTION_POINTER_UP | (1 << MotionEvent.ACTION_POINTER_INDEX_SHIFT), both, new float[]{300, 200, 901, 561});
        sendPointers(v, MotionEvent.ACTION_UP, new int[]{0}, new float[]{320, 210});
        Bitmap b = v.export();
        assertNotNull(b);
        assertTrue("ảnh chữ ký " + b.getWidth() + "x" + b.getHeight(), b.getWidth() > 200 && b.getWidth() < 300 && b.getHeight() < 200);
    }

    @Test
    public void cancelledSignatureStrokeDoesNotJump() {
        MarkupActivity.SignPadView v = signPad();
        send(v, MotionEvent.ACTION_DOWN, 100, 100);
        send(v, MotionEvent.ACTION_MOVE, 200, 150);
        send(v, MotionEvent.ACTION_CANCEL, 900, 560);
        Bitmap b = v.export();
        assertNotNull(b);
        assertTrue("huỷ thao tác: nét không được nối tới điểm huỷ (" + b.getWidth() + "x" + b.getHeight() + ")", b.getWidth() < 250);
    }

    @Test
    public void fastSignatureKeepsBatchedSamples() {
        MarkupActivity.SignPadView v = signPad();
        send(v, MotionEvent.ACTION_DOWN, 100, 300);
        MotionEvent e = MotionEvent.obtain(t0, t0 += 5, MotionEvent.ACTION_MOVE, 200, 60, 0);
        e.addBatch(t0 += 5, 300, 300, 1, 1, 0);
        v.dispatchTouchEvent(e);
        e.recycle();
        send(v, MotionEvent.ACTION_UP, 300, 300);
        Bitmap b = v.export();
        assertNotNull(b);
        assertTrue("mẫu gộp bị bỏ: nét cong thành đoạn thẳng (cao " + b.getHeight() + ")", b.getHeight() > 120);
    }
}
