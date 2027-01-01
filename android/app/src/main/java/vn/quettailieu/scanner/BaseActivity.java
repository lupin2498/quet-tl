package vn.quettailieu.scanner;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.MotionEvent;

import java.util.ArrayList;

/**
 * Lớp nền cho các màn hình:
 * - gắn lại việc nền đang chờ kết quả (BgTask) khi màn hình bị dựng lại giữa chừng;
 * - chặn mở trùng một màn hình khi người dùng chạm đúp (hai lần chạm cách nhau vài chục mili-giây);
 * - bỏ cú chạm bắt đầu trước khi hộp thoại gần nhất hiện xong (chạm đúp nút mở hộp thoại trên máy chậm) và cú chạm ngay sau
 *   khi hộp thoại đóng (chạm đúp một mục của hộp thoại);
 * - hoãn việc mở màn hình / hộp thoại sang lúc màn hình đang hiển thị (Android chặn mở Activity
 *   khi ứng dụng đang ở nền, nên việc xong lúc người dùng đã rời đi phải đợi họ quay lại).
 */
abstract class BaseActivity extends Activity {
    private static final long RELAUNCH_GUARD_MS = 700;

    private boolean resumedNow, startedNow;
    private final ArrayList<Runnable> whenResumed = new ArrayList<>();
    private String lastLaunchKey;
    private long lastLaunchAt;
    /** Thời điểm bắt đầu của cử chỉ đang bị bỏ (xem dispatchTouchEvent); -1: không bỏ. */
    private long droppedDownTime = -1;

    boolean isResumedNow() {
        return resumedNow;
    }

    /** Màn hình đang hiện (kể cả khi hộp thoại hệ thống / cửa sổ khác đang ở trước). */
    boolean isStartedNow() {
        return startedNow;
    }

    /** Khoá nhận kết quả việc nền (BgTask): màn hình dựng lại có cùng khoá thì nhận tiếp; null: không nhận. */
    String taskKey() {
        return null;
    }

    /** Việc nền không có hộp thoại chờ (nhập ảnh) bắt đầu / xong: hiện / ẩn vòng quay của màn hình. */
    void onTaskBusy(boolean on) {
    }

    /** Ghi tài liệu; không ghi được (hết dung lượng) thì báo cho người dùng và trả về false. */
    boolean saveDoc(DocStore.Doc d) {
        try {
            DocStore.write(d);
            return true;
        } catch (java.io.IOException e) {
            Ui.toast(this, "Không lưu được thay đổi: " + Ui.msg(e));
            return false;
        }
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        // mật độ màn hình đổi được khi ứng dụng đang chạy (Cài đặt → Cỡ hiển thị, máy gập): màn hình được dựng lại nhưng tiến
        // trình thì không
        Ui.init(this);
    }

    @Override
    protected void onStart() {
        startedNow = true;
        super.onStart();
    }

    @Override
    protected void onStop() {
        startedNow = false;
        super.onStop();
    }

    /** Chạy ngay nếu màn hình đang hiển thị, nếu không thì chạy khi người dùng quay lại (bỏ nếu màn hình đã đóng). */
    void runWhenResumed(Runnable r) {
        if (!Ui.alive(this)) return;
        if (resumedNow) r.run();
        else whenResumed.add(r);
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumedNow = true;
        // sau khi lớp con xử lý xong onResume
        Ui.MAIN.post(new Runnable() {
            @Override
            public void run() {
                if (resumedNow) BgTask.attach(BaseActivity.this, taskKey());
            }
        });
        if (!whenResumed.isEmpty()) {
            final ArrayList<Runnable> todo = new ArrayList<>(whenResumed);
            whenResumed.clear();
            // chạy sau khi lớp con xử lý xong onResume
            Ui.MAIN.post(new Runnable() {
                @Override
                public void run() {
                    for (Runnable r : todo) runWhenResumed(r);
                }
            });
        }
    }

    @Override
    protected void onPause() {
        resumedNow = false;
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        whenResumed.clear();
        BgTask.detach(this, isFinishing());
        super.onDestroy();
    }

    /**
     * Cú chạm bắt đầu TRƯỚC khi hộp thoại gần nhất hiện xong mà tới sau: lần chạm thứ hai của một cú chạm đúp xếp hàng trong
     * lúc hộp thoại đang dựng — hệ thống vẫn giao nó cho màn hình này vì lúc chạm chưa có cửa sổ hộp thoại. Bỏ cả cử chỉ
     * đó, nếu không nút bên dưới bị bấm lần nữa và mở hộp thoại thứ hai chồng lên (máy ảo API 34 chậm: bộ chặn theo thời
     * gian của Ui.show không đủ). Chạm lên chính hộp thoại không đi qua đây; chạm sau khi hộp thoại hiện xong vẫn đi tiếp.
     * Cũng vậy với cú chạm tới khi hộp thoại đang hiện (cửa sổ của nó chưa dựng xong) và lần chạm thứ hai ngay sau khi hộp
     * thoại đóng (Ui.tapBelongsToDialog).
     */
    @Override
    public boolean dispatchTouchEvent(MotionEvent ev) {
        if (ev.getActionMasked() == MotionEvent.ACTION_DOWN) {
            droppedDownTime = Ui.tapBelongsToDialog(this, ev.getEventTime()) ? ev.getDownTime() : -1;
        }
        if (droppedDownTime != -1 && ev.getDownTime() == droppedDownTime) return true;
        return super.dispatchTouchEvent(ev);
    }

    @Override
    public void startActivityForResult(Intent intent, int requestCode, Bundle options) {
        if (intent != null) {
            ComponentName cn = intent.getComponent();
            String key = cn != null ? cn.getClassName() : intent.getAction();
            long now = SystemClock.uptimeMillis();
            if (key != null) {
                if (key.equals(lastLaunchKey) && now - lastLaunchAt < RELAUNCH_GUARD_MS) return;
                lastLaunchKey = key;
                lastLaunchAt = now;
            }
        }
        super.startActivityForResult(intent, requestCode, options);
    }
}
