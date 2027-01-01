package vn.quettailieu.scanner;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;

import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

import vn.quettailieu.scanner.core.PdfWriter;

/** Xuất PDF / ảnh, chia sẻ, lưu vào máy (xuất Word: WordExport). */
final class Exporter {
    private Exporter() {}

    static final String PREFS = "settings";
    static final String KEY_PDF_SIZE = "pdf_size";

    static int pdfSize(Context c) {
        return c.getSharedPreferences(PREFS, 0).getInt(KEY_PDF_SIZE, PdfWriter.SIZE_A4);
    }

    static void setPdfSize(Context c, int v) {
        c.getSharedPreferences(PREFS, 0).edit().putInt(KEY_PDF_SIZE, v).apply();
    }

    static String pdfSizeName(int v) {
        switch (v) {
            case PdfWriter.SIZE_LETTER: return "Letter";
            case PdfWriter.SIZE_FIT: return "Theo ảnh";
            default: return "A4";
        }
    }

    /** Danh sách file ảnh kết quả của các trang (chụp lại tại thời điểm gọi, trên luồng chính). */
    static ArrayList<File> pageFiles(DocStore.Doc d) throws IOException {
        ArrayList<File> out = new ArrayList<>();
        for (DocStore.Page p : d.pages) {
            if (!d.outReady(p)) throw new IOException("Trang chưa xử lý xong");
            out.add(d.file(p.out));
        }
        if (out.isEmpty()) throw new IOException("Tài liệu không có trang");
        return out;
    }

    /** Ghi PDF theo luồng: ảnh từng trang được chép thẳng từ đĩa, không nạp cả tài liệu vào bộ nhớ. */
    static void writePdf(List<File> pages, int sizeMode, String title, OutputStream os) throws IOException {
        List<PdfWriter.Source> src = new ArrayList<>();
        for (File f : pages) src.add(new PdfWriter.FileSource(f));
        PdfWriter.writeSources(os, src, sizeMode, title);
    }

    /** Tên đầu của file tạm khi lưu vào máy (trong thư mục cache); lần lưu bị ngắt thì ImageUtil.cleanCache dọn. */
    static final String SAVE_PREFIX = "save_";

    /** File tạm để dựng nội dung trước khi ghi vào nơi người dùng chọn (SaveTarget). */
    static File saveTemp(Context c, String ext) {
        return new File(c.getCacheDir(), SAVE_PREFIX + System.currentTimeMillis() + ext);
    }

    static File buildPdf(Context c, List<File> pages, int sizeMode, String title) throws IOException {
        return buildPdf(new File(ShareProvider.shareDir(c), Ui.safeName(title) + ".pdf"), pages, sizeMode, title);
    }

    /** Ghi file PDF f (qua f.part rồi đổi tên: lỗi giữa chừng không để lại file dở). */
    static File buildPdf(File f, List<File> pages, int sizeMode, String title) throws IOException {
        File tmp = new File(f.getPath() + ".part");
        boolean ok = false;
        try {
            OutputStream os = new BufferedOutputStream(new FileOutputStream(tmp), 256 * 1024);
            try {
                writePdf(pages, sizeMode, title, os);
                os.flush();
            } finally {
                os.close();
            }
            DocStore.rename(tmp, f);
            ok = true;
        } finally {
            if (!ok) tmp.delete();
        }
        return f;
    }

    static ArrayList<File> buildImages(Context c, List<File> pages, String title) throws IOException {
        ArrayList<File> out = new ArrayList<>();
        String base = Ui.safeName(title);
        int i = 1;
        for (File src : pages) {
            File f = new File(ShareProvider.shareDir(c), pages.size() == 1 ? base + ".jpg" : base + "_" + i + ".jpg");
            DocStore.copy(new FileInputStream(src), f);
            out.add(f);
            i++;
        }
        return out;
    }

    /** Loại việc của BgTask: xuất PDF / ảnh, ghép trang — mỗi lúc chỉ một việc. */
    private static final String KIND = "export";
    /** Một tác vụ runWithProgress đang chạy, chưa báo xong (chỉ đọc / ghi trên luồng chính). */
    private static boolean running;
    /** Thời điểm (uptimeMillis) tác vụ gần nhất bắt đầu / báo xong; 0 nếu chưa chạy tác vụ nào. */
    private static long lastStartAt, lastDoneAt;
    /** Lần gọi mới trong khoảng này sau khi tác vụ trước bắt đầu / xong là cú chạm thứ hai của một lần chạm đúp. */
    private static final long REPEAT_GUARD_MS = 500;

    /**
     * Chạy tác vụ nền kèm hộp thoại chờ; trả về false nếu KHÔNG chạy. Tác vụ sống ngoài màn hình a (BgTask): a bị dựng lại
     * giữa chừng thì màn hình mới hiện lại hộp thoại chờ và nhận kết quả — job và finish không được giữ a.
     * Hộp thoại chờ che cả màn hình nên trong lúc một tác vụ
     * đang chạy không có lần bấm hợp lệ nào khác: lần gọi thứ hai là cú chạm thứ hai của một lần chạm đúp lên nút chạy thẳng
     * tác vụ ("Lưu ảnh") lọt tới màn hình trước khi cửa sổ hộp thoại chờ nhận được chạm — bỏ, nếu không ảnh được lưu hai lần
     * vào Thư viện và hai hộp thoại chờ chồng nhau (cùng loại lỗi với chạm đúp nút mở hộp thoại, xem Ui.show /
     * BaseActivity.dispatchTouchEvent). Tác vụ NGẮN (lưu một ảnh nhỏ: vài chục mili-giây) thì xong — hộp thoại chờ đã đóng —
     * trước khi cú chạm thứ hai tới, nên cờ "đang chạy" không đủ: lần gọi mới trong REPEAT_GUARD_MS sau khi tác vụ trước
     * XONG cũng bị bỏ (máy ảo API 24: chạm đúp cách nhau 40 ms vẫn lưu hai ảnh khi chỉ có cờ).
     */
    static boolean runWithProgress(Activity a, String msg, final Callable job, BgTask.Finish finish) {
        long now = android.os.SystemClock.uptimeMillis();
        if (running) {
            // tác vụ trước chạy đã lâu, của một màn hình khác nên ở đây không có hộp thoại chờ: báo cho người dùng
            if (now - lastStartAt >= REPEAT_GUARD_MS) Ui.toast(a, "Đang xử lý, vui lòng đợi giây lát");
            return false;
        }
        if (lastDoneAt != 0 && now - lastDoneAt < REPEAT_GUARD_MS) return false;
        running = true;
        lastStartAt = now;
        try {
            BgTask.start(a, KIND, BgTask.keyOf(a), msg, false, Processor.EXEC, new BgTask.Job() {
                @Override
                public void run(BgTask t) throws Exception {
                    job.call();
                }
            }, finish, new Runnable() {
                @Override
                public void run() {
                    running = false;
                    lastDoneAt = android.os.SystemClock.uptimeMillis();
                }
            });
        } catch (RuntimeException e) {
            // không xếp được việc: không để cờ "đang chạy" kẹt lại (mọi lần xuất về sau sẽ bị bỏ)
            running = false;
            throw e;
        }
        return true;
    }

    interface Callable {
        void call() throws Exception;
    }

    /** Mở bảng chia sẻ; nếu ứng dụng đang ở nền thì đợi người dùng quay lại (Android chặn mở màn hình từ nền). */
    static void startChooser(final Activity a, final Intent send, final String title) {
        Runnable r = new Runnable() {
            @Override
            public void run() {
                try {
                    a.startActivity(Intent.createChooser(send, title));
                } catch (Throwable t) {
                    Ui.toast(a, "Không có ứng dụng để chia sẻ");
                }
            }
        };
        if (a instanceof BaseActivity) ((BaseActivity) a).runWhenResumed(r);
        else r.run();
    }

    static void sharePdf(Activity act, DocStore.Doc d) {
        final ArrayList<File> pages;
        try {
            pages = pageFiles(d);
        } catch (IOException e) {
            Ui.toast(act, "Lỗi tạo PDF: " + Ui.msg(e));
            return;
        }
        final Context app = act.getApplicationContext();
        final String title = d.title;
        final int sizeMode = pdfSize(act);
        final File[] holder = new File[1];
        runWithProgress(act, "Đang tạo PDF…", new Callable() {
            @Override
            public void call() throws Exception {
                holder[0] = buildPdf(app, pages, sizeMode, title);
            }
        }, new BgTask.Finish() {
            @Override
            public void run(Activity a, Throwable error, boolean cancelled) {
                if (error != null) {
                    Ui.toast(a, "Lỗi tạo PDF: " + Ui.msg(error));
                    return;
                }
                Uri u = ShareProvider.uriFor(holder[0]);
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("application/pdf");
                send.putExtra(Intent.EXTRA_STREAM, u);
                send.putExtra(Intent.EXTRA_SUBJECT, title);
                send.setClipData(ClipData.newRawUri(title, u));
                send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startChooser(a, send, "Chia sẻ PDF");
            }
        });
    }

    static void shareImages(Activity act, DocStore.Doc d) {
        final ArrayList<File> pages;
        try {
            pages = pageFiles(d);
        } catch (IOException e) {
            Ui.toast(act, "Lỗi: " + Ui.msg(e));
            return;
        }
        final Context app = act.getApplicationContext();
        final String title = d.title;
        final List<File> files = new ArrayList<>();
        runWithProgress(act, "Đang chuẩn bị ảnh…", new Callable() {
            @Override
            public void call() throws Exception {
                files.addAll(buildImages(app, pages, title));
            }
        }, new BgTask.Finish() {
            @Override
            public void run(Activity a, Throwable error, boolean cancelled) {
                if (error != null || files.isEmpty()) {
                    Ui.toast(a, "Lỗi: " + (error == null ? "không có trang" : Ui.msg(error)));
                    return;
                }
                Intent send;
                ArrayList<Uri> uris = new ArrayList<>();
                for (File f : files) uris.add(ShareProvider.uriFor(f));
                if (uris.size() == 1) {
                    send = new Intent(Intent.ACTION_SEND);
                    send.putExtra(Intent.EXTRA_STREAM, uris.get(0));
                } else {
                    send = new Intent(Intent.ACTION_SEND_MULTIPLE);
                    send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
                }
                send.setType("image/jpeg");
                ClipData cd = ClipData.newRawUri(title, uris.get(0));
                for (int i = 1; i < uris.size(); i++) cd.addItem(new ClipData.Item(uris.get(i)));
                send.setClipData(cd);
                send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startChooser(a, send, "Chia sẻ ảnh");
            }
        });
    }

    /** Ghi PDF vào Uri do người dùng chọn (ACTION_CREATE_DOCUMENT). */
    static void savePdfTo(Activity act, DocStore.Doc d, final Uri target) {
        final Context app = act.getApplicationContext();
        final ArrayList<File> pages;
        try {
            pages = pageFiles(d);
        } catch (IOException e) {
            SaveTarget.abandon(app, target);
            Ui.toast(act, "Lỗi lưu PDF: " + Ui.msg(e));
            return;
        }
        final String title = d.title;
        final int sizeMode = pdfSize(act);
        boolean started = runWithProgress(act, "Đang lưu PDF…", new Callable() {
            @Override
            public void call() throws Exception {
                SaveTarget t = new SaveTarget(app, target);
                File tmp = saveTemp(app, ".pdf");
                boolean ok = false;
                try {
                    buildPdf(tmp, pages, sizeMode, title);
                    t.write(tmp);
                    ok = true;
                } finally {
                    tmp.delete();
                    t.close(ok);
                }
            }
        }, new BgTask.Finish() {
            @Override
            public void run(Activity a, Throwable error, boolean cancelled) {
                Ui.toast(a, error == null ? "Đã lưu PDF" : "Lỗi lưu PDF: " + Ui.msg(error));
            }
        });
        // không chạy (một tác vụ khác chưa xong): không để lại file rỗng ở nơi người dùng vừa chọn
        if (!started) SaveTarget.abandon(app, target);
    }

    /** Lưu ảnh các trang vào Thư viện (Pictures/QuetTaiLieu). */
    static void saveImagesToGallery(Activity act, DocStore.Doc d) {
        final ArrayList<File> pages;
        try {
            pages = pageFiles(d);
        } catch (IOException e) {
            Ui.toast(act, "Lỗi lưu ảnh: " + Ui.msg(e));
            return;
        }
        final Context app = act.getApplicationContext();
        final String base = Ui.safeName(d.title);
        final int[] count = new int[1];
        runWithProgress(act, "Đang lưu ảnh…", new Callable() {
            @Override
            public void call() throws Exception {
                int i = 1;
                for (File src : pages) {
                    String name = pages.size() == 1 ? base : base + "_" + i;
                    i++;
                    saveOneImage(app, src, name);
                    count[0]++;
                }
            }
        }, new BgTask.Finish() {
            @Override
            public void run(Activity a, Throwable error, boolean cancelled) {
                if (error != null) Ui.toast(a, "Lỗi lưu ảnh: " + Ui.msg(error) + (count[0] > 0 ? " (đã lưu " + count[0] + " ảnh)" : ""));
                else Ui.toast(a, "Đã lưu " + count[0] + " ảnh vào Thư viện (Pictures/QuetTaiLieu)");
            }
        });
    }

    private static Uri insertImage(ContentResolver cr, String name) {
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, name + ".jpg");
        v.put(MediaStore.MediaColumns.MIME_TYPE, "image/jpeg");
        v.put("relative_path", Environment.DIRECTORY_PICTURES + "/QuetTaiLieu");
        v.put("is_pending", 1);
        try {
            return cr.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** Lưu một ảnh vào Thư viện với tên `base`.jpg (tự thêm " (2)", " (3)"… nếu đã có file trùng tên). */
    private static void saveOneImage(Context c, File src, String base) throws IOException {
        if (Build.VERSION.SDK_INT >= 29) {
            // MediaStore tự đổi tên nếu trùng — nhưng chỉ tới " (31)": tài liệu lưu nhiều lần hơn thế thì thêm giờ vào tên
            ContentResolver cr = c.getContentResolver();
            Uri uri = insertImage(cr, base);
            if (uri == null) uri = insertImage(cr, base + "_" + System.currentTimeMillis());
            if (uri == null) throw new IOException("Không tạo được ảnh trong Thư viện");
            boolean ok = false;
            try {
                OutputStream os = cr.openOutputStream(uri);
                if (os == null) throw new IOException("Không ghi được ảnh");
                InputStream in = new FileInputStream(src);
                try {
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
                } finally {
                    in.close();
                    os.close();
                }
                ContentValues done = new ContentValues();
                done.put("is_pending", 0);
                cr.update(uri, done, null, null);
                ok = true;
            } finally {
                // ghi dở -> xoá mục đang chờ, không để lại ảnh hỏng trong Thư viện
                if (!ok) {
                    try {
                        cr.delete(uri, null, null);
                    } catch (Throwable ignored) {
                    }
                }
            }
        } else {
            File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "QuetTaiLieu");
            if (!dir.exists() && !dir.mkdirs()) throw new IOException("Không tạo được thư mục ảnh");
            // không ghi đè ảnh đã lưu trước đó của tài liệu khác trùng tên
            File f = new File(dir, base + ".jpg");
            for (int k = 2; f.exists() && k < 1000; k++) f = new File(dir, base + " (" + k + ").jpg");
            DocStore.copy(new FileInputStream(src), f);
            MediaScannerConnection.scanFile(c, new String[]{f.getPath()}, new String[]{"image/jpeg"}, null);
        }
    }
}
