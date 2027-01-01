package vn.quettailieu.scanner;

import android.app.Activity;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.net.Uri;
import android.os.Bundle;
import android.os.Looper;
import android.os.Parcel;
import android.os.ParcelFileDescriptor;
import android.os.Parcelable;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;

import org.robolectric.shadows.ShadowContentResolver;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;

import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

/** Dữ liệu và thao tác dùng chung cho các phép thử (ảnh tổng hợp, nhà cung cấp nội dung giả, chờ việc nền). */
final class Fx {
    private Fx() {}

    /**
     * Trả các biến tĩnh về như lúc ứng dụng vừa khởi động: các phép thử chạy chung một tiến trình mà đồng hồ uptimeMillis
     * của Robolectric lại bắt đầu từ đầu ở mỗi phép thử, nên khoảng chặn chạm đúp tính từ phép thử trước sẽ bỏ nhầm việc.
     */
    static void reset() throws Exception {
        Ocr.impl = "";
        set(Exporter.class, "running", false);
        set(Exporter.class, "lastStartAt", 0L);
        set(Exporter.class, "lastDoneAt", 0L);
        // đồng hồ bắt đầu từ 100 ms: 0 sẽ bị coi là "vừa mở hộp thoại"
        set(Ui.class, "lastDialogAt", -100000L);
        set(Ui.class, "lastWaitAt", -100000L);
        set(Ui.class, "lastClosedAt", -100000L);
        set(Ui.class, "lastDialog", null);
        ((java.util.Collection<?>) field(BgTask.class, "TASKS").get(null)).clear();
        forgetMemory();
        org.robolectric.shadows.ShadowToast.reset();
    }

    /** Như khi cả tiến trình bị thu hồi: dữ liệu trong bộ nhớ của Handoff, SaveTarget mất; file và cài đặt còn. */
    static void forgetMemory() throws Exception {
        ((java.util.Map<?, ?>) field(Handoff.class, "MEM").get(null)).clear();
        ((java.util.Collection<?>) field(SaveTarget.class, "ACTIVE").get(null)).clear();
    }

    private static java.lang.reflect.Field field(Class<?> k, String name) throws Exception {
        java.lang.reflect.Field f = k.getDeclaredField(name);
        f.setAccessible(true);
        return f;
    }

    private static void set(Class<?> k, String name, Object v) throws Exception {
        field(k, name).set(null, v);
    }

    static Bitmap paper(int w, int h, int seed) {
        Bitmap b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(b);
        c.drawColor(Color.WHITE);
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setColor(Color.BLACK);
        for (int y = h / 8; y < h * 7 / 8; y += h / 20) c.drawRect(w / 8f, y, w * (0.55f + 0.05f * ((y + seed) % 6)), y + h / 90f, p);
        return b;
    }

    static File jpeg(Context c, String name, int w, int h, int seed) throws IOException {
        File f = new File(c.getCacheDir(), name);
        Bitmap b = paper(w, h, seed);
        ImageUtil.saveJpeg(b, f, 90);
        b.recycle();
        return f;
    }

    /** Tài liệu n trang đã xử lý xong (ảnh kết quả có sẵn trên đĩa). */
    static DocStore.Doc doc(Context c, int n) throws Exception {
        final DocStore.Doc d = DocStore.create(c, false);
        for (int i = 0; i < n; i++) {
            File f = jpeg(c, "src_" + i + ".jpg", 620, 877, i);
            DocStore.Page p = DocStore.addPage(d, f, new int[]{620, 877}, new float[]{0, 0, 620, 0, 620, 877, 0, 877}, false, -1);
            p.filter = vn.quettailieu.scanner.core.Enhancer.ORIGINAL;
        }
        DocStore.syncHeader(d);
        for (DocStore.Page p : d.pages) Processor.render(d.dir, p);
        DocStore.save(d);
        return d;
    }

    /** Chạy việc trên luồng chính + đợi việc nền tới khi điều kiện đúng. */
    static void until(String what, Callable<Boolean> cond) throws Exception {
        long end = System.currentTimeMillis() + 15000;
        while (true) {
            shadowOf(Looper.getMainLooper()).idle();
            if (cond.call()) return;
            if (System.currentTimeMillis() > end) throw new AssertionError("quá giờ chờ: " + what);
            Thread.sleep(10);
        }
    }

    static void spin(int ms) throws Exception {
        long end = System.currentTimeMillis() + ms;
        while (System.currentTimeMillis() < end) {
            shadowOf(Looper.getMainLooper()).idle();
            Thread.sleep(5);
        }
    }

    /** Giữ hàng đợi việc nền đứng yên tới khi gọi countDown (để dựng lại màn hình đúng lúc việc chưa xong). */
    static CountDownLatch hold(ExecutorService ex, int threads) {
        final CountDownLatch l = new CountDownLatch(1);
        for (int i = 0; i < threads; i++) {
            ex.execute(new Runnable() {
                @Override
                public void run() {
                    try {
                        l.await();
                    } catch (InterruptedException ignored) {
                    }
                }
            });
        }
        return l;
    }

    static int parcelSize(Parcelable p) {
        Parcel q = Parcel.obtain();
        q.writeParcelable(p, 0);
        int n = q.dataSize();
        q.recycle();
        return n;
    }

    static int parcelSize(Bundle b) {
        Parcel q = Parcel.obtain();
        q.writeBundle(b);
        int n = q.dataSize();
        q.recycle();
        return n;
    }

    static View byDesc(Activity a, String desc) {
        View v = byDesc(a.getWindow().getDecorView(), desc);
        assertTrue("không thấy \"" + desc + "\"", v != null);
        return v;
    }

    static View byDesc(View v, String desc) {
        if (v.getContentDescription() != null && desc.contentEquals(v.getContentDescription())) return v;
        if (v instanceof ViewGroup) {
            ViewGroup g = (ViewGroup) v;
            for (int i = 0; i < g.getChildCount(); i++) {
                View r = byDesc(g.getChildAt(i), desc);
                if (r != null) return r;
            }
        }
        return null;
    }

    private static long clock = 1000;

    /** Vẽ một nét zigzag `n` điểm trong khung nhìn v. */
    /** Kéo một ngón từ (x0, y0) tới (x1, y1), toạ độ trong view. */
    static void drag(View v, float x0, float y0, float x1, float y1) {
        long t = android.os.SystemClock.uptimeMillis();
        float[][] at = {{x0, y0}, {(x0 + x1) / 2, (y0 + y1) / 2}, {x1, y1}};
        for (int i = 0; i <= at.length; i++) {
            float[] p = at[Math.min(i, at.length - 1)];
            int a = i == 0 ? android.view.MotionEvent.ACTION_DOWN : i == at.length ? android.view.MotionEvent.ACTION_UP : android.view.MotionEvent.ACTION_MOVE;
            android.view.MotionEvent e = android.view.MotionEvent.obtain(t, t + 16L * i, a, p[0], p[1], 0);
            v.dispatchTouchEvent(e);
            e.recycle();
        }
    }

    /** Điểm ảnh (x, y) của ảnh w x h trong màn hình cắt -> toạ độ trong view (cùng cách đặt ảnh với CropView). */
    static float[] cropPoint(View v, int w, int h, float x, float y) {
        float pad = Ui.dpf(22);
        float s = Math.min((v.getWidth() - 2 * pad) / w, (v.getHeight() - 2 * pad) / h);
        return new float[]{(v.getWidth() - w * s) / 2f + x * s, (v.getHeight() - h * s) / 2f + y * s};
    }

    static View byType(Activity a, Class<?> k) {
        return byType(a.getWindow().getDecorView(), k);
    }

    private static View byType(View v, Class<?> k) {
        if (k.isInstance(v)) return v;
        if (v instanceof android.view.ViewGroup) {
            android.view.ViewGroup g = (android.view.ViewGroup) v;
            for (int i = 0; i < g.getChildCount(); i++) {
                View f = byType(g.getChildAt(i), k);
                if (f != null) return f;
            }
        }
        return null;
    }

    static void stroke(View v, int n, float y0) {
        float w = v.getWidth(), h = v.getHeight();
        long t0 = clock;
        for (int i = 0; i <= n; i++) {
            float x = w * (0.25f + 0.5f * i / n), y = h * (y0 + (i % 2 == 0 ? 0f : 0.02f));
            int a = i == 0 ? MotionEvent.ACTION_DOWN : i == n ? MotionEvent.ACTION_UP : MotionEvent.ACTION_MOVE;
            MotionEvent e = MotionEvent.obtain(t0, clock += 8, a, x, y, 0);
            v.dispatchTouchEvent(e);
            e.recycle();
        }
    }

    // ------------------------------------------------------------------ nơi lưu do người dùng chọn

    /** Nhà cung cấp tài liệu tối giản: mở file theo đúng nghĩa của chế độ mở (như ExternalStorageProvider), xoá được. */
    static class Docs extends ContentProvider {
        static final String AUTH = "test.docs";
        File dir;
        final ArrayList<String> modes = new ArrayList<>();
        boolean refuseWt;
        /** Tên các file mà lần ghi nào cũng báo hết dung lượng. */
        final ArrayList<String> noRoom = new ArrayList<>();

        @Override
        public boolean onCreate() {
            return true;
        }

        File file(Uri u) {
            return new File(dir, u.getLastPathSegment());
        }

        @Override
        public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
            modes.add(mode);
            if (refuseWt && mode.contains("t")) throw new IllegalArgumentException("Unsupported mode " + mode);
            File f = mode.contains("w") && noRoom.contains(uri.getLastPathSegment()) ? new File("/dev/full") : file(uri);
            return ParcelFileDescriptor.open(f, ParcelFileDescriptor.parseMode(mode));
        }

        /** Từ API 29 hệ thống gọi bản bốn tham số này (không có trong android.jar API 23 dùng để biên dịch). */
        public Bundle call(String authority, String method, String arg, Bundle extras) {
            if ("android:deleteDocument".equals(method)) {
                Uri u = extras.getParcelable("uri");
                file(u).delete();
                return new Bundle();
            }
            return null;
        }

        @Override
        public Bundle call(String method, String arg, Bundle extras) {
            return call(AUTH, method, arg, extras);
        }

        @Override
        public Cursor query(Uri uri, String[] proj, String s, String[] sa, String so) {
            File f = file(uri);
            if (!f.exists()) return null;
            MatrixCursor c = new MatrixCursor(new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE});
            c.addRow(new Object[]{f.getName(), f.length()});
            return c;
        }

        @Override
        public String getType(Uri uri) {
            return uri.getPath() != null && uri.getPath().endsWith(".jpg") ? "image/jpeg" : "application/pdf";
        }

        @Override
        public Uri insert(Uri uri, ContentValues values) {
            return null;
        }

        @Override
        public int delete(Uri uri, String selection, String[] selectionArgs) {
            return 0;
        }

        @Override
        public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
            return 0;
        }
    }

    static Docs docs(Context c) {
        Docs p = new Docs();
        android.content.pm.ProviderInfo pi = new android.content.pm.ProviderInfo();
        pi.authority = Docs.AUTH;
        pi.grantUriPermissions = true;
        pi.exported = true;
        p.attachInfo(c, pi);
        p.dir = new File(c.getCacheDir(), "nguoidung");
        p.dir.mkdirs();
        ShadowContentResolver.registerProviderInternal(Docs.AUTH, p);
        return p;
    }

    static Intent open(Context c, Class<?> k, DocStore.Doc d) {
        Intent i = new Intent(c, k);
        i.putExtra("doc", d.id);
        return i;
    }

    static boolean toasted(String part) {
        String t = org.robolectric.shadows.ShadowToast.getTextOfLatestToast();
        return t != null && t.contains(part);
    }

    static void waitToast(final String part) throws Exception {
        until("thông báo \"" + part + "\"", new Callable<Boolean>() {
            @Override
            public Boolean call() {
                return toasted(part);
            }
        });
    }

    /** Đợi màn hình a mở màn hình có tên lớp / hành động `what`. */
    static Intent waitStarted(final Activity a, final String what) throws Exception {
        final Intent[] got = new Intent[1];
        until("mở " + what, new Callable<Boolean>() {
            @Override
            public Boolean call() {
                Intent i = shadowOf(a).peekNextStartedActivity();
                if (i == null) return false;
                String n = i.getComponent() != null ? i.getComponent().getClassName() : i.getAction();
                if (n == null || !n.endsWith(what)) return false;
                got[0] = i;
                return true;
            }
        });
        return got[0];
    }

    static void waitLoaded(final Activity a, final String desc) throws Exception {
        until("nạp trang", new Callable<Boolean>() {
            @Override
            public Boolean call() {
                View v = byDesc(a.getWindow().getDecorView(), desc);
                return v instanceof PageCanvasView && ((PageCanvasView) v).hasImage() && v.getWidth() > 0;
            }
        });
    }

    static void waitFinishing(final Activity a) throws Exception {
        until("đóng " + a.getClass().getSimpleName(), new Callable<Boolean>() {
            @Override
            public Boolean call() {
                return a.isFinishing();
            }
        });
    }

    static View byText(View v, String text) {
        if (v instanceof android.widget.TextView && text.contentEquals(((android.widget.TextView) v).getText())) return v;
        if (v instanceof ViewGroup) {
            ViewGroup g = (ViewGroup) v;
            for (int i = 0; i < g.getChildCount(); i++) {
                View r = byText(g.getChildAt(i), text);
                if (r != null) return r;
            }
        }
        return null;
    }

    static void clickText(Activity a, String text) {
        View v = byText(a.getWindow().getDecorView(), text);
        assertTrue("không thấy chữ \"" + text + "\"", v != null);
        while (v != null && !v.hasOnClickListeners()) v = (View) v.getParent();
        v.performClick();
    }

    /** Vẽ cả màn hình một lượt: Robolectric không tự vẽ khung hình, mà các vùng trang nạp ảnh khi được vẽ. */
    static void draw(Activity a) {
        View v = a.getWindow().getDecorView();
        if (v.getWidth() == 0) return;
        Bitmap b = Bitmap.createBitmap(v.getWidth(), v.getHeight(), Bitmap.Config.ARGB_8888);
        v.draw(new Canvas(b));
        b.recycle();
    }

    /** Hộp thoại đang hiện trên cùng (null: không có). */
    static android.app.AlertDialog dialog() {
        android.app.AlertDialog d = org.robolectric.shadows.ShadowAlertDialog.getLatestAlertDialog();
        return d != null && d.isShowing() ? d : null;
    }

    static Uri docUri(String name) {
        return DocumentsContract.buildDocumentUri(Docs.AUTH, name);
    }

    /** Chỗ doc.json.tmp là một thư mục: mọi lần ghi doc.json đều lỗi cho tới khi unblock. */
    static File block(DocStore.Doc d) {
        File f = new File(d.dir, "doc.json.tmp/giu-cho");
        assertTrue(f.mkdirs());
        return f;
    }

    static void unblock(File f) {
        f.delete();
        f.getParentFile().delete();
    }

    static int countSuffix(File dir, String suffix) {
        int n = 0;
        for (String s : dir.list()) if (s.endsWith(suffix)) n++;
        return n;
    }

    static void write(File f, byte[] data) throws IOException {
        FileOutputStream o = new FileOutputStream(f);
        o.write(data);
        o.close();
    }

    /** Mọi lần ghi vào f báo hết dung lượng (ENOSPC) — /dev/full của Linux. */
    static void full(File f) throws Exception {
        f.delete();
        java.nio.file.Files.createSymbolicLink(f.toPath(), new File("/dev/full").toPath());
    }
}
