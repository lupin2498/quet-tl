package vn.quettailieu.scanner;

import android.app.Activity;
import android.app.ProgressDialog;
import android.content.DialogInterface;

import java.util.ArrayList;
import java.util.concurrent.Executor;

/**
 * Việc nền mà người dùng đang chờ kết quả (xuất PDF / ảnh, chuyển sang Word, ghép trang, nhập ảnh), sống NGOÀI Activity. Việc
 * kéo dài từ chưa tới một giây tới vài phút; trong lúc đó màn hình có thể bị huỷ rồi dựng lại (đổi cỡ chữ / cỡ hiển thị /
 * giao diện tối, "Không giữ hoạt động", hệ thống thu hồi màn hình đang ở nền). Màn hình mới cùng khoá (BaseActivity.taskKey)
 * tự gắn lại: hộp thoại chờ hiện lại, kết quả (bảng chia sẻ, thông báo đã lưu, mở trình chỉnh sửa) được báo trên màn hình mới
 * thay vì bị bỏ mất. Việc xong lúc ứng dụng đang ở nền thì chờ người dùng quay lại mới báo.
 * Chỉ dùng trên luồng chính, trừ cancelled() và message().
 */
final class BgTask {
    interface Job {
        void run(BgTask t) throws Exception;
    }

    /** Việc làm khi xong, trên màn hình đang hiển thị — có thể không còn là màn hình đã bắt đầu, chỉ dùng tham số a. */
    interface Finish {
        /** cancelled: người dùng đã bấm Huỷ (kể cả khi việc vẫn kịp xong). */
        void run(Activity a, Throwable error, boolean cancelled);
    }

    private static final ArrayList<BgTask> TASKS = new ArrayList<>();

    /** Loại việc: mỗi loại có quy tắc riêng về việc chạy chồng nhau (Exporter, WordExport). */
    final String kind;
    /** Màn hình nhận kết quả (BaseActivity.taskKey); null: chỉ màn hình đã bắt đầu. */
    final String key;
    private final Finish finish;
    private final boolean cancelable;
    /** Nội dung hộp thoại chờ; null: không hiện hộp thoại (màn hình có vòng quay riêng). */
    private String message;
    private volatile boolean cancelled;
    private boolean finished;
    private Throwable error;
    private Activity host;
    private ProgressDialog pd;

    static String keyOf(Activity a) {
        return a instanceof BaseActivity ? ((BaseActivity) a).taskKey() : null;
    }

    private BgTask(String kind, String key, String message, boolean cancelable, Finish finish) {
        this.kind = kind;
        this.key = key;
        this.message = message;
        this.cancelable = cancelable;
        this.finish = finish;
    }

    /**
     * Bắt đầu việc trên ex. ended (có thể null): chạy trên luồng chính ngay khi việc xong, dù kết quả đã báo được cho người
     * dùng hay chưa.
     */
    static BgTask start(Activity a, String kind, String key, String message, boolean cancelable, Executor ex, final Job job, Finish finish,
                        final Runnable ended) {
        // kết quả cũ không còn màn hình nào nhận: người dùng đã sang việc khác, không báo muộn nữa (màn hình nhận còn đó, chỉ
        // đang khuất, thì giữ: nó báo khi hiện lại)
        for (int i = TASKS.size() - 1; i >= 0; i--) {
            BgTask t = TASKS.get(i);
            if (t.finished && (t.host == null || !Ui.alive(t.host))) t.remove();
        }
        final BgTask t = new BgTask(kind, key, message, cancelable, finish);
        t.host = a;
        TASKS.add(t);
        t.showDialog();
        try {
            ex.execute(new Runnable() {
                @Override
                public void run() {
                    Throwable err = null;
                    try {
                        job.run(t);
                    } catch (Throwable x) {
                        err = x;
                    }
                    final Throwable e = err;
                    Ui.MAIN.post(new Runnable() {
                        @Override
                        public void run() {
                            t.finished = true;
                            t.error = e;
                            if (ended != null) ended.run();
                            t.deliver();
                        }
                    });
                }
            });
        } catch (RuntimeException e) {
            // không xếp được việc: không để hộp thoại chờ kẹt lại
            t.remove();
            throw e;
        }
        return t;
    }

    boolean cancelled() {
        return cancelled;
    }

    void cancel() {
        cancelled = true;
    }

    /** Đổi nội dung hộp thoại chờ (gọi được từ luồng nền). */
    void message(final String m) {
        Ui.MAIN.post(new Runnable() {
            @Override
            public void run() {
                message = m;
                try {
                    if (pd != null && pd.isShowing()) pd.setMessage(m);
                } catch (Throwable ignored) {
                }
            }
        });
    }

    /** Có việc loại `kind` đang chạy / chờ báo kết quả cho màn hình `key` (không tính việc đã huỷ). */
    static boolean busy(String kind, String key) {
        for (BgTask t : TASKS) if (!t.cancelled && t.kind.equals(kind) && key != null && key.equals(t.key)) return true;
        return false;
    }

    /** Bỏ các việc loại `kind` chưa báo xong (việc đang chạy thì huỷ). */
    static void cancelAll(String kind) {
        for (int i = TASKS.size() - 1; i >= 0; i--) {
            BgTask t = TASKS.get(i);
            if (!t.kind.equals(kind)) continue;
            t.cancelled = true;
            t.remove();
        }
    }

    /** Màn hình khoá `key` vừa hiện (onResume): nhận các việc của nó — hiện lại hộp thoại chờ hoặc báo kết quả. */
    static void attach(Activity a, String key) {
        if (!Ui.alive(a)) return;
        for (BgTask t : new ArrayList<>(TASKS)) {
            boolean fresh = t.host != a;
            if (fresh) {
                if (key == null || !key.equals(t.key)) continue;
                t.dismiss();
                t.host = a;
            }
            if (t.finished) t.deliver();
            else if (!t.cancelled && (fresh || (t.pd == null && t.message != null))) t.showDialog();
        }
    }

    /**
     * Màn hình bị huỷ (onDestroy): gỡ hộp thoại chờ khỏi màn hình đó (không rò cửa sổ), việc vẫn chạy tiếp và chờ màn hình
     * dựng lại nhận kết quả. Màn hình đóng hẳn (closed) thì không ai cần kết quả nữa: huỷ — nếu không, lần mở tài liệu sau đó
     * bảng chia sẻ của lần xuất cũ tự bật lên.
     */
    static void detach(Activity a, boolean closed) {
        for (BgTask t : new ArrayList<>(TASKS)) {
            if (t.host != a) continue;
            t.dismiss();
            t.host = null;
            if (t.key == null || closed) {
                t.cancelled = true;
                t.remove();
            }
        }
    }

    @SuppressWarnings("deprecation")
    private void showDialog() {
        if (host == null || !Ui.alive(host)) return;
        if (message == null) {
            if (host instanceof BaseActivity) ((BaseActivity) host).onTaskBusy(true);
            return;
        }
        ProgressDialog d = new ProgressDialog(host, android.R.style.Theme_Material_Dialog_Alert);
        d.setMessage(message);
        d.setCancelable(false);
        if (cancelable) {
            d.setButton(DialogInterface.BUTTON_NEGATIVE, "Huỷ", new DialogInterface.OnClickListener() {
                @Override
                public void onClick(DialogInterface x, int which) {
                    cancelled = true;
                }
            });
        }
        Ui.guardTaps(d);
        try {
            d.show();
            Ui.waitShown(d);
            pd = d;
        } catch (RuntimeException ignored) {
            // màn hình vừa đóng: việc vẫn chạy, kết quả báo khi màn hình cùng khoá hiện lại
        }
    }

    private void dismiss() {
        if (message == null && host instanceof BaseActivity && Ui.alive(host)) ((BaseActivity) host).onTaskBusy(false);
        ProgressDialog d = pd;
        pd = null;
        if (d != null) {
            try {
                d.dismiss();
            } catch (Throwable ignored) {
            }
            Ui.dialogClosed(d);
        }
    }

    private void remove() {
        dismiss();
        host = null;
        TASKS.remove(this);
    }

    /**
     * Báo kết quả trên màn hình đang gắn. Chưa có màn hình nào, hoặc màn hình đang khuất hẳn (người dùng ở ứng dụng khác) thì
     * chờ attach: báo lúc đó thì thông báo trôi mất, bảng chia sẻ không mở được. Việc đã huỷ thì bỏ qua.
     */
    private void deliver() {
        Activity a = host;
        if (a != null && !Ui.alive(a)) a = null;
        boolean shown = a != null && (!(a instanceof BaseActivity) || ((BaseActivity) a).isStartedNow());
        if (!shown && !cancelled) return;
        remove();
        if (shown) finish.run(a, error, cancelled);
    }
}
