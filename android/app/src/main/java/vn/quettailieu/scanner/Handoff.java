package vn.quettailieu.scanner;

import android.content.Context;

import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;

/**
 * Giữ dữ liệu có thể LỚN (nét vẽ, các bước hoàn tác) qua lần dựng lại màn hình và chuyển nó về màn hình đã mở. Bundle của
 * onSaveInstanceState và Intent kết quả đi qua Binder, cả tiến trình chỉ có chung ~1 MB: vài chục nét vẽ là đủ vượt (mỗi bước
 * hoàn tác chép lại mọi nét), và hệ thống dừng ứng dụng (TransactionTooLargeException) ngay khi người dùng bấm Home hoặc ✓.
 * Ở đây dữ liệu nằm trong bộ nhớ, kèm một file để còn dùng được khi tiến trình bị thu hồi; Bundle / Intent chỉ mang tên.
 */
final class Handoff {
    private Handoff() {}

    /** Dung lượng tối đa của các bước hoàn tác được giữ lại (ký tự); các bước mới nhất được ưu tiên. */
    private static final int MAX_HISTORY = 4_000_000;

    private static final HashMap<String, String> MEM = new HashMap<>();

    private static File dir(Context c) {
        return new File(c.getFilesDir(), "state");
    }

    private static File file(Context c, String name) {
        return new File(dir(c), name);
    }

    /** Cất dữ liệu dưới tên `name` (null: tên mới); trả về tên để đặt vào Bundle / Intent. */
    static String put(Context c, String name, String data) {
        String n = name != null ? name : DocStore.newId("h");
        synchronized (MEM) {
            MEM.put(n, data);
        }
        File f = file(c, n);
        try {
            f.getParentFile().mkdirs();
            FileOutputStream o = new FileOutputStream(f);
            try {
                o.write(data.getBytes("UTF-8"));
            } finally {
                o.close();
            }
        } catch (Exception e) {
            // hết dung lượng: trong bộ nhớ vẫn còn — chỉ mất khi cả tiến trình bị thu hồi
            f.delete();
        }
        return n;
    }

    /** null: không còn (file bị xoá, hết dung lượng lúc cất). */
    static String get(Context c, String name) {
        if (name == null || name.contains("/")) return null;
        synchronized (MEM) {
            String s = MEM.get(name);
            if (s != null) return s;
        }
        try {
            return DocStore.readText(file(c, name));
        } catch (Exception e) {
            return null;
        }
    }

    static void drop(Context c, String name) {
        if (name == null || name.contains("/")) return;
        synchronized (MEM) {
            MEM.remove(name);
        }
        file(c, name).delete();
    }

    /** Dọn file của các màn hình không bao giờ được dựng lại (ứng dụng bị đóng hẳn). */
    static void clean(Context c, long olderThanMs) {
        File[] fs = dir(c).listFiles();
        if (fs == null) return;
        long now = System.currentTimeMillis();
        for (File f : fs) if (now - f.lastModified() > olderThanMs) f.delete();
    }

    /** Nội dung đang sửa + các bước hoàn tác / làm lại. */
    static final class State {
        String main = "";
        final ArrayList<String> undo = new ArrayList<>(), redo = new ArrayList<>();
    }

    /** Mỗi mục một dòng (chuỗi JSON không bao giờ chứa ký tự xuống dòng): dòng đầu là nội dung, sau đó "U…" / "R…". */
    static String pack(String main, List<String> undo, List<String> redo) {
        // giữ các bước gần nhất, bỏ bớt bước cũ khi quá lớn
        int room = MAX_HISTORY;
        int u0 = undo.size(), r0 = redo.size();
        while (u0 > 0 && undo.get(u0 - 1).length() <= room) room -= undo.get(--u0).length();
        while (r0 > 0 && redo.get(r0 - 1).length() <= room) room -= redo.get(--r0).length();
        StringBuilder sb = new StringBuilder(main.length() + (MAX_HISTORY - room) + 64);
        sb.append(main);
        for (int i = u0; i < undo.size(); i++) sb.append("\nU").append(undo.get(i));
        for (int i = r0; i < redo.size(); i++) sb.append("\nR").append(redo.get(i));
        return sb.toString();
    }

    static State unpack(String s) {
        if (s == null) return null;
        State st = new State();
        int p = s.indexOf('\n');
        st.main = p < 0 ? s : s.substring(0, p);
        while (p >= 0) {
            int q = s.indexOf('\n', p + 1);
            String line = q < 0 ? s.substring(p + 1) : s.substring(p + 1, q);
            if (line.startsWith("U")) st.undo.add(line.substring(1));
            else if (line.startsWith("R")) st.redo.add(line.substring(1));
            p = q;
        }
        return st;
    }
}
