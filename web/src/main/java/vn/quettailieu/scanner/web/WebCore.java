package vn.quettailieu.scanner.web;

import java.util.ArrayList;
import java.util.List;

import org.teavm.jso.JSBody;
import org.teavm.jso.JSByRef;
import org.teavm.jso.JSExport;
import org.teavm.jso.JSObject;

import vn.quettailieu.scanner.core.DocDetector;
import vn.quettailieu.scanner.core.DocLayout;
import vn.quettailieu.scanner.core.DocxWriter;
import vn.quettailieu.scanner.core.Enhancer;
import vn.quettailieu.scanner.core.Geom;
import vn.quettailieu.scanner.core.PdfWriter;
import vn.quettailieu.scanner.core.Retouch;
import vn.quettailieu.scanner.core.VietSpell;
import vn.quettailieu.scanner.core.WordDoc;

/**
 * Lớp nối của bản web (PWA): các hàm tĩnh dưới đây được TeaVM biên dịch cùng lõi thuật toán (core/*.java — đúng mã của
 * bản Android, không sửa) thành mô-đun JavaScript `core.js`. Giao diện web gọi chúng trong Web Worker.
 *
 * Mảng điểm ảnh / toạ độ / byte đi qua ranh giới JS <-> Java KHÔNG sao chép: phía JS đưa Int32Array / Float32Array /
 * Int8Array, phía Java nhận như int[] / float[] / byte[] trên cùng vùng nhớ (hàm `ints`, `floats`, `bytes`; chiều ngược
 * lại là `js`). Vì vậy tham số và kết quả khai kiểu JSObject. Điểm ảnh ở dạng ARGB (0xAARRGGBB) như bản Android; ảnh lấy
 * từ canvas (RGBA theo byte) phải qua `swapRB` trước và sau khi xử lý.
 *
 * Trạng thái (danh sách nét xoá, các trang PDF / Word đang gom) nằm trong biến tĩnh: mỗi worker là một bản riêng của lõi
 * và chỉ chạy một việc một lúc.
 */
public final class WebCore {
    private WebCore() {}

    /** Số phiên bản của giao diện lớp nối (giao diện web kiểm khi nạp: core.js cũ trong bộ nhớ đệm sẽ không khớp). */
    static final int API = 1;

    // ------------------------------------------------------------------ cầu nối mảng (không sao chép)

    @JSBody(params = "a", script = "return a;")
    @JSByRef
    private static native int[] ints(JSObject a);

    @JSBody(params = "a", script = "return a;")
    @JSByRef
    private static native float[] floats(JSObject a);

    @JSBody(params = "a", script = "return a;")
    @JSByRef
    private static native byte[] bytes(JSObject a);

    @JSBody(params = "a", script = "return a;")
    private static native JSObject js(@JSByRef int[] a);

    @JSBody(params = "a", script = "return a;")
    private static native JSObject js(@JSByRef float[] a);

    @JSBody(params = "a", script = "return a;")
    private static native JSObject js(@JSByRef byte[] a);

    @JSExport
    public static int api() {
        return API;
    }

    /** Đổi chỗ kênh đỏ / xanh tại chỗ: RGBA theo byte của canvas (đọc thành int: 0xAABBGGRR) <-> ARGB của lõi. */
    @JSExport
    public static void swapRB(JSObject px) {
        int[] p = ints(px);
        for (int i = 0; i < p.length; i++) {
            int v = p[i];
            p[i] = (v & 0xFF00FF00) | ((v & 0xFF) << 16) | ((v >> 16) & 0xFF);
        }
    }

    // ------------------------------------------------------------------ hình học

    /** Tìm 4 góc trang giấy trên ảnh ARGB; null nếu không thấy. */
    @JSExport
    public static JSObject detect(JSObject px, int w, int h) {
        DocDetector.Result r = DocDetector.detect(ints(px), w, h);
        return r == null || r.quad == null ? null : js(r.quad);
    }

    @JSExport
    public static JSObject outputSize(JSObject quad, float imgW, float imgH, double focal, boolean snap, int maxLong) {
        return js(Geom.outputSize(floats(quad), imgW, imgH, focal, snap, maxLong));
    }

    @JSExport
    public static JSObject warp(JSObject src, int sw, int sh, JSObject quad, int ow, int oh) {
        return js(Geom.warp(ints(src), sw, sh, floats(quad), ow, oh));
    }

    @JSExport
    public static boolean isConvex(JSObject quad) {
        return Geom.isConvex(floats(quad));
    }

    @JSExport
    public static JSObject orderQuad(JSObject pts) {
        return js(Geom.order(floats(pts)));
    }

    /** Dời các điểm chuẩn hoá (0..1 theo vùng cắt cũ) sang vùng cắt mới — dùng khi cắt lại trang đã có chỉnh sửa. */
    @JSExport
    public static JSObject remapPts(JSObject pts, JSObject oldQuad, JSObject newQuad) {
        return js(Retouch.remap(floats(pts), floats(oldQuad), floats(newQuad)));
    }

    @JSExport
    public static float remapScale(JSObject oldQuad, JSObject newQuad) {
        return Retouch.remapScale(floats(oldQuad), floats(newQuad));
    }

    // ------------------------------------------------------------------ bộ lọc

    @JSExport
    public static void enhance(JSObject px, int w, int h, int mode, boolean geometric) {
        Enhancer.apply(ints(px), w, h, mode, geometric);
    }

    @JSExport
    public static String filterName(int mode) {
        return Enhancer.name(mode);
    }

    @JSExport
    public static int filterToggle(int code, int mode) {
        return Enhancer.toggle(code, mode);
    }

    @JSExport
    public static boolean filterHas(int code, int mode) {
        return Enhancer.has(code, mode);
    }

    @JSExport
    public static boolean filterIsCombo(int code) {
        return Enhancer.isCombo(code);
    }

    @JSExport
    public static JSObject filterMembers(int code) {
        return js(Enhancer.members(code));
    }

    @JSExport
    public static JSObject filterModes() {
        return js(Enhancer.MODES.clone());
    }

    @JSExport
    public static boolean removesFingers(int code) {
        return Enhancer.removesFingers(code);
    }

    @JSExport
    public static boolean movesPixels(int code) {
        return Enhancer.movesPixels(code);
    }

    // ------------------------------------------------------------------ gỡ ngón tay / xoá thông minh

    @JSExport
    public static boolean hasFinger(JSObject px, int w, int h) {
        return Retouch.hasFinger(ints(px), w, h);
    }

    private static final ArrayList<Retouch.Op> OPS = new ArrayList<>();

    @JSExport
    public static void opsClear() {
        OPS.clear();
    }

    /** Thêm một thao tác xoá (kiểu Retouch.PEN..HAND, bề rộng nét / bề ngang ảnh, toạ độ chuẩn hoá). */
    @JSExport
    public static void opsAdd(int kind, float width, JSObject pts) {
        if (kind < Retouch.PEN || kind > Retouch.HAND) return;
        OPS.add(new Retouch.Op(kind, width, floats(pts).clone()));
    }

    /** Áp các thao tác đã thêm bằng opsAdd lên ảnh rồi xoá danh sách. */
    @JSExport
    public static void applyErase(JSObject px, int w, int h) {
        try {
            if (!OPS.isEmpty()) Retouch.applyErase(ints(px), w, h, OPS);
        } finally {
            OPS.clear();
        }
    }

    /**
     * Áp MỘT thao tác xoá lên ảnh (màn hình Xóa thông minh áp từng thao tác ngay khi người dùng vẽ xong, như
     * EraseActivity.addOp). Trả về false khi không có gì bị xoá (thao tác đó sẽ bị bỏ khỏi danh sách).
     */
    @JSExport
    public static boolean eraseOne(JSObject px, int w, int h, int kind, float width, JSObject pts) {
        if (kind < Retouch.PEN || kind > Retouch.HAND) return false;
        int[] p = ints(px);
        if (kind == Retouch.HAND) return Retouch.erase(p, w, h, Retouch.HAND, null);
        byte[] m = new byte[w * h];
        Retouch.opMask(m, w, h, new Retouch.Op(kind, width, floats(pts).clone()));
        return Retouch.erase(p, w, h, kind, m);
    }

    // ------------------------------------------------------------------ PDF

    private static final ArrayList<byte[]> JPEGS = new ArrayList<>();

    @JSExport
    public static void pdfBegin() {
        JPEGS.clear();
    }

    @JSExport
    public static void pdfAdd(JSObject jpeg) {
        JPEGS.add(bytes(jpeg));
    }

    /** {rộng, cao, số kênh} của ảnh JPEG; null nếu không phải JPEG đọc được. */
    @JSExport
    public static JSObject jpegInfo(JSObject jpeg) {
        PdfWriter.JpegInfo i = PdfWriter.readJpegInfo(bytes(jpeg));
        return i == null ? null : js(new int[]{i.width, i.height, i.components});
    }

    @JSExport
    public static JSObject pdfEnd(int sizeMode, String title) throws java.io.IOException {
        try {
            return js(PdfWriter.toBytes(JPEGS, sizeMode, title));
        } finally {
            JPEGS.clear();
        }
    }

    // ------------------------------------------------------------------ Word

    /** Nạp dữ liệu sửa chính tả (vispell.txt); trả về số âm tiết, 0 nếu dữ liệu hỏng (khi đó không sửa chính tả). */
    @JSExport
    public static int spellLoad(JSObject data) {
        try {
            VietSpell s = VietSpell.parse(bytes(data));
            DocLayout.setSpeller(s);
            return s.size();
        } catch (Throwable t) {
            DocLayout.setSpeller(null);
            return 0;
        }
    }

    private static final ArrayList<WordDoc.Page> PAGES = new ArrayList<>();
    private static DocLayout.Result cur;
    private static int[] curPx;
    private static int curW, curH, curSize;
    private static ArrayList<DocLayout.Word> curWords;

    @JSExport
    public static void wordBegin() {
        PAGES.clear();
        wordDrop();
    }

    /** Bỏ trang đang phân tích (nếu có). */
    @JSExport
    public static void wordDrop() {
        if (cur != null) cur.release();
        cur = null;
        curPx = null;
        curWords = null;
    }

    private static ArrayList<DocLayout.Word> words(String texts, JSObject boxes, JSObject lines, JSObject confs, int pass) {
        ArrayList<DocLayout.Word> out = new ArrayList<>();
        if (texts == null || texts.length() == 0) return out;
        String[] t = texts.split("\n", -1);
        float[] b = floats(boxes), c = floats(confs);
        int[] l = ints(lines);
        for (int i = 0; i < t.length && i * 4 + 3 < b.length; i++) {
            String s = t[i].trim();
            if (s.length() == 0) continue;
            DocLayout.Word w = new DocLayout.Word(s, b[i * 4], b[i * 4 + 1], b[i * 4 + 2], b[i * 4 + 3], i < l.length ? l[i] : -1);
            if (i < c.length) w.conf = c[i];
            w.pass = pass;
            out.add(w);
        }
        return out;
    }

    private static JSObject info() {
        int tables = 0;
        for (WordDoc.Block bl : cur.page.blocks) if (bl.table != null) tables++;
        return js(new int[]{cur.lines, tables, cur.rereadN, cur.page.pics.size()});
    }

    /**
     * Phân tích một trang: px là ảnh trang ARGB (giữ lại tới wordKeep / wordDrop), các từ của bộ nhận dạng ở dạng phẳng
     * (chữ cách nhau bằng xuống dòng; khung x0,y0,x1,y1 theo điểm ảnh; số dòng; độ tin cậy 0..1).
     * Trả về {số dòng chữ, số bảng, số cụm mực cần nhận dạng lại, số hình}.
     */
    @JSExport
    public static JSObject wordAnalyze(JSObject px, int w, int h, String texts, JSObject boxes, JSObject lines, JSObject confs, int sizeMode) {
        wordDrop();
        curPx = ints(px);
        curW = w;
        curH = h;
        curSize = sizeMode;
        curWords = words(texts, boxes, lines, confs, 0);
        cur = DocLayout.analyze(curPx, w, h, curWords, sizeMode);
        return info();
    }

    /** Ảnh để nhận dạng lại (ARGB, cùng cỡ trang; null nếu không có cụm mực chữ nào chưa đọc). */
    @JSExport
    public static JSObject wordReread() {
        if (cur == null) return null;
        int[] img = cur.rereadImage();
        return img == null ? null : js(img);
    }

    /** Phân tích lại trang hiện tại cùng các từ của lượt nhận dạng lại (pass = 1). */
    @JSExport
    public static JSObject wordAnalyzeAgain(String texts, JSObject boxes, JSObject lines, JSObject confs) {
        if (cur == null || curPx == null) return null;
        ArrayList<DocLayout.Word> both = new ArrayList<>(curWords);
        both.addAll(words(texts, boxes, lines, confs, 1));
        cur.release();
        cur = DocLayout.analyze(curPx, curW, curH, both, curSize);
        return info();
    }

    /** {rộng, cao} của hình thứ i trên trang hiện tại. */
    @JSExport
    public static JSObject wordPicSize(int i) {
        WordDoc.Pic p = cur.page.pics.get(i);
        return js(new int[]{Math.max(1, p.px1 - p.px0), Math.max(1, p.py1 - p.py0)});
    }

    /** Điểm ảnh ARGB của hình thứ i (đã chuẩn hoá nền, xoá chữ đã đọc). */
    @JSExport
    public static JSObject wordPic(int i) {
        return js(cur.picture(cur.page.pics.get(i)));
    }

    /** Đặt dữ liệu ảnh nén (JPEG) cho hình thứ i. */
    @JSExport
    public static void wordSetPic(int i, JSObject data) {
        WordDoc.Pic p = cur.page.pics.get(i);
        p.data = bytes(data).clone();
        p.ext = "jpeg";
    }

    /** Nhận trang hiện tại vào tài liệu (mọi hình phải đã có dữ liệu) và giải phóng dữ liệu phân tích. */
    @JSExport
    public static void wordKeep() {
        if (cur == null) return;
        PAGES.add(cur.page);
        wordDrop();
    }

    /** Thêm trang chỉ gồm ảnh trang (không nhận dạng được chữ). */
    @JSExport
    public static void wordPicturePage(int w, int h, int sizeMode, JSObject jpeg) {
        wordDrop();
        WordDoc.Page page = DocLayout.picturePage(w, h, sizeMode);
        byte[] data = bytes(jpeg).clone();
        for (WordDoc.Pic pic : page.pics) {
            pic.data = data;
            pic.ext = "jpeg";
        }
        PAGES.add(page);
    }

    @JSExport
    public static int wordPages() {
        return PAGES.size();
    }

    /** Ghi file .docx từ các trang đã gom. */
    @JSExport
    public static JSObject wordEnd(String title, String isoTime) throws java.io.IOException {
        try {
            List<WordDoc.Page> pages = new ArrayList<>(PAGES);
            return js(DocxWriter.toBytes(pages, title, isoTime));
        } finally {
            PAGES.clear();
            wordDrop();
        }
    }

    /** document.xml của các trang đã gom (kiểm thử: so với bản JVM). */
    @JSExport
    public static String wordXml() {
        return DocxWriter.documentXml(new ArrayList<>(PAGES));
    }

    /**
     * Sửa chính tả một trang chữ (các dòng cách nhau bằng xuống dòng, các từ trong dòng cách nhau bằng tab) — kiểm thử đối
     * chiếu với bản JVM (cùng định dạng spell_cases.tsv của tests/tools/make_spell_cases.py).
     */
    @JSExport
    public static String spellPage(String text) {
        VietSpell sp = DocLayout.getSpeller();
        if (sp == null || text == null) return text;
        String[] ls = text.split("\n", -1);
        String[][] in = new String[ls.length][];
        for (int i = 0; i < ls.length; i++) in[i] = ls[i].split("\t", -1);
        String[][] out = sp.correctLines(in);
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < out.length; i++) {
            if (i > 0) sb.append('\n');
            for (int k = 0; k < out[i].length; k++) {
                if (k > 0) sb.append('\t');
                sb.append(out[i][k]);
            }
        }
        return sb.toString();
    }
}
