package vn.quettailieu.scanner;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashSet;
import java.util.Set;

/**
 * File đích do người dùng chọn trong bộ chọn của hệ thống (ACTION_CREATE_DOCUMENT): một file RỖNG bộ chọn vừa tạo, hoặc file
 * CÓ SẴN mà người dùng đồng ý ghi đè. Ba điều phải giữ:
 * - không lưu được thì file rỗng vừa tạo không ở lại, còn file có sẵn phải nguyên vẹn khi chưa ghi gì vào nó (nội dung mới
 *   luôn được dựng xong ở file tạm rồi mới mở file đích);
 * - ghi đè file dài hơn không để lại phần đuôi của file cũ (từ Android 10, mở với chế độ "w" không cắt ngắn file — đuôi cũ làm
 *   hỏng cả PDF lẫn Word);
 * - ứng dụng bị tắt giữa chừng (chuyển sang Word có thể mất vài phút) thì lần mở sau dọn file rỗng đó (cleanPending).
 * Gọi trên luồng nền.
 */
final class SaveTarget {
    private static final String KEY_PENDING = "pending_targets";
    /** Các file đích rỗng đang chờ ghi trong tiến trình này: không phải của lần lưu bị ngắt (cleanPending chạy song song). */
    private static final Set<String> ACTIVE = new HashSet<>();

    private final Context app;
    private final ContentResolver cr;
    private final Uri uri;
    /** File có sẵn có nội dung (hoặc không rõ): chỉ được xoá khi chính lần lưu này đã ghi dở vào nó. */
    private final boolean existing;
    private boolean touched;

    SaveTarget(Context c, Uri uri) {
        app = c.getApplicationContext();
        cr = app.getContentResolver();
        this.uri = uri;
        existing = size(cr, uri) != 0;
        if (!existing) remember(true);
    }

    /** Kích thước file; -1 nếu không biết. */
    private static long size(ContentResolver cr, Uri uri) {
        Cursor c = null;
        try {
            c = cr.query(uri, new String[]{OpenableColumns.SIZE}, null, null, null);
            if (c == null || !c.moveToFirst()) return -1;
            int i = c.getColumnIndex(OpenableColumns.SIZE);
            return i < 0 || c.isNull(i) ? -1 : c.getLong(i);
        } catch (Throwable t) {
            return -1;
        } finally {
            if (c != null) c.close();
        }
    }

    /** Chép file đã dựng xong vào file đích. */
    void write(File src) throws IOException {
        InputStream in = new FileInputStream(src);
        try {
            boolean cut = true;
            OutputStream os;
            try {
                os = cr.openOutputStream(uri, "wt");
            } catch (Exception e) {
                // nơi lưu không nhận chế độ cắt ngắn
                os = cr.openOutputStream(uri, "w");
                cut = false;
            }
            if (os == null) throw new IOException("Không ghi được file");
            touched = true;
            try {
                byte[] buf = new byte[64 * 1024];
                int n;
                long total = 0;
                while ((n = in.read(buf)) > 0) {
                    os.write(buf, 0, n);
                    total += n;
                }
                os.flush();
                if (!cut && os instanceof FileOutputStream) {
                    try {
                        ((FileOutputStream) os).getChannel().truncate(total);
                    } catch (IOException ignored) {
                        // không phải file thường (đường ống tới dịch vụ lưu trữ): không có đuôi cũ
                    }
                }
            } finally {
                os.close();
            }
        } finally {
            in.close();
        }
    }

    /** Kết thúc: ok = false thì dọn file rỗng / file ghi dở ở nơi người dùng chọn. */
    void close(boolean ok) {
        if (!ok && (!existing || touched)) delete(cr, uri);
        remember(false);
    }

    /** Không lưu nữa (chưa bắt đầu ghi): chỉ dọn file rỗng do bộ chọn vừa tạo. Gọi được trên luồng chính. */
    static void abandon(Context c, final Uri uri) {
        final Context app = c.getApplicationContext();
        Processor.IO.execute(new Runnable() {
            @Override
            public void run() {
                new SaveTarget(app, uri).close(false);
            }
        });
    }

    private static void delete(ContentResolver cr, Uri uri) {
        try {
            DocumentsContract.deleteDocument(cr, uri);
        } catch (Throwable ignored) {
        }
    }

    // ------------------------------------------------------------------ dọn file rỗng của lần lưu bị ngắt

    private void remember(boolean on) {
        synchronized (SaveTarget.class) {
            if (on) ACTIVE.add(uri.toString());
            else ACTIVE.remove(uri.toString());
            SharedPreferences sp = app.getSharedPreferences(Exporter.PREFS, 0);
            Set<String> s = new HashSet<>(sp.getStringSet(KEY_PENDING, new HashSet<String>()));
            if (on ? !s.add(uri.toString()) : !s.remove(uri.toString())) return;
            sp.edit().putStringSet(KEY_PENDING, s).apply();
        }
        // quyền với file đích mất khi màn hình bị đóng hẳn: giữ lại để lần mở sau còn dọn được
        int flags = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
        try {
            if (on) cr.takePersistableUriPermission(uri, flags);
            else cr.releasePersistableUriPermission(uri, flags);
        } catch (Throwable ignored) {
            // nơi lưu không cho giữ quyền lâu dài
        }
    }

    /** Ứng dụng vừa khởi động: xoá các file đích còn rỗng của những lần lưu bị ngắt (gọi trên luồng nền, trước mọi lần lưu). */
    static void cleanPending(Context c) {
        Context app = c.getApplicationContext();
        Set<String> s = new HashSet<>(app.getSharedPreferences(Exporter.PREFS, 0).getStringSet(KEY_PENDING, new HashSet<String>()));
        for (String u : s) {
            synchronized (SaveTarget.class) {
                if (ACTIVE.contains(u)) continue;
            }
            try {
                // file đã có nội dung (lần lưu xong đúng lúc ứng dụng bị tắt) thì giữ
                new SaveTarget(app, Uri.parse(u)).close(false);
            } catch (Throwable ignored) {
            }
        }
    }
}
