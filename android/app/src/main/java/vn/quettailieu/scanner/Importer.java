package vn.quettailieu.scanner;

import android.app.Activity;
import android.content.Context;
import android.net.Uri;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

/**
 * Nhập ảnh từ thư viện / ứng dụng khác ở luồng nền: chép vào thư mục tạm của ứng dụng và (tuỳ chọn) tìm mép trang. Chạy bằng
 * BgTask nên màn hình bị dựng lại giữa chừng không làm mất các ảnh đang nhập.
 */
final class Importer {
    final List<File> files = new ArrayList<>();
    /** Kết quả tìm mép của từng ảnh trong files; rỗng nếu không tìm. */
    final List<Processor.Detection> dets = new ArrayList<>();
    int failed;
    private boolean full;

    private final Context app;
    private final List<Uri> uris;
    private final boolean detect;

    Importer(Context app, List<Uri> uris, boolean detect) {
        this.app = app;
        this.uris = new ArrayList<>(uris);
        this.detect = detect;
    }

    void start(Activity a, BgTask.Finish finish) {
        BgTask.start(a, "import", BgTask.keyOf(a), null, false, Processor.IO, new BgTask.Job() {
            @Override
            public void run(BgTask t) {
                for (Uri u : uris) {
                    if (t.cancelled()) break;
                    File f = null;
                    try {
                        f = ImageUtil.importUri(app, u);
                        Processor.Detection d = detect ? Processor.detect(f.getPath()) : null;
                        files.add(f);
                        if (d != null) dets.add(d);
                    } catch (Throwable e) {
                        if (f != null) f.delete();
                        if (Ui.noSpace(e)) full = true;
                        failed++;
                    }
                }
                // người dùng đã đóng màn hình: không ai nhận các ảnh này nữa
                if (t.cancelled()) for (File f : files) f.delete();
            }
        }, finish, null);
    }

    String failedText() {
        return failed + (full ? " ảnh không nhập được: hết dung lượng lưu trữ — hãy xoá bớt tài liệu cũ rồi thử lại" : " ảnh không đọc được");
    }
}
