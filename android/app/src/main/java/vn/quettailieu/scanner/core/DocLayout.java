package vn.quettailieu.scanner.core;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

/**
 * Phân tích bố cục một trang quét (ảnh đã nắn phẳng + các từ do bộ nhận dạng chữ trả về) thành mô hình trang cho Word
 * (WordDoc.Page), giữ nguyên bố cục:
 *  1. độ sáng chuẩn hoá theo nền giấy -> mặt nạ mực; ảnh phân tích thu nhỏ (cạnh dài ~1000) để dò đường kẻ;
 *  2. đường kẻ ngang / dọc dài, mảnh (Flatten.findRules) rồi kiểm lại ở độ phân giải đầy đủ (phủ kín, mảnh, thẳng);
 *  3. khử nghiêng toạ độ theo độ dốc đường kẻ / dòng chữ (không lấy mẫu lại ảnh);
 *  4. lưới bảng từ đường kẻ (phương pháp "lattice": gộp đường thẳng hàng, nhóm các đường chạm nhau, ô lưới không bị
 *     đường kẻ ngăn thì gộp -> ô gộp ngang / dọc, viền từng cạnh);
 *  5. từ -> ô bảng hoặc chữ tự do; gom thành dòng; đo đường chân chữ, cỡ chữ (theo bề rộng với số đo Times New Roman,
 *     theo chiều cao thân chữ khi dòng ngắn), nét đậm (bề dày nét so với cả trang), màu mực;
 *  6. mỗi dòng thành một đoạn đặt đúng chỗ (giãn chữ / giãn dấu cách để từng từ nằm đúng vị trí, tab cho khoảng trống
 *     lớn); dòng đứng cạnh bảng hoặc chồng lên dòng khác thành hộp chữ;
 *  7. mực còn lại không thuộc chữ đã nhận dạng hay đường kẻ (con dấu, chữ ký, hình, chữ viết tay không đọc được) thành
 *     hình cắt từ ảnh trang; đường kẻ rời thành đường vẽ (hoặc gạch chân nếu nằm sát dưới chữ).
 * Java thuần, không phụ thuộc Android. Bản Swift: ios/Sources/DocLayout.swift (port 1-1, CI đối chiếu kết quả).
 */
public final class DocLayout {
    private DocLayout() {}

    /** Một từ do bộ nhận dạng chữ trả về: nội dung + khung trên ảnh trang (điểm ảnh, gốc trên-trái). */
    public static final class Word {
        public String text;
        public float x0, y0, x1, y1;
        /** Chỉ số dòng theo bộ nhận dạng (-1: không biết). */
        public int line = -1;
        /** Độ tin cậy 0..1 do bộ nhận dạng báo (1 nếu không biết); từ dưới MIN_CONF bị bỏ (thành hình nếu có mực). */
        public float conf = 1f;
        /**
         * Lượt nhận dạng: 0 = cả trang; 1 = nhận dạng lại trên Result.rereadImage() (chỉ còn phần mực chữ chưa đọc được, đã
         * xoá đường kẻ) — chủ yếu là chữ viết tay trong ô bảng.
         */
        public int pass;
        /**
         * Phần của một từ đã bị tách tại đường kẻ dọc của bảng (splitAcrossRules): không gọt ký tự đầu / cuối nữa — chữ của
         * từ gốc đã được xét ở lượt phân tích trước; chữ số viết tay "1" sát đường kẻ ô không phải đường kẻ đọc thành chữ.
         */
        boolean keepEnds;

        public Word() {}

        public Word(String text, float x0, float y0, float x1, float y1, int line) {
            this.text = text;
            this.x0 = x0;
            this.y0 = y0;
            this.x1 = x1;
            this.y1 = y1;
            this.line = line;
        }
    }

    /** Khổ trang Word và cách đặt ảnh trang lên đó (giống PdfWriter): điểm ảnh (x, y) -> (ox + x*scale, oy + y*scale) pt. */
    public static final class Geometry {
        public double pageW, pageH, scale, ox, oy;
    }

    public static Geometry geometry(int w, int h, int sizeMode) {
        Geometry g = new Geometry();
        double iw = Math.max(1, w), ih = Math.max(1, h);
        if (sizeMode == PdfWriter.SIZE_FIT) {
            double k = 842.0 / Math.max(iw, ih);
            g.pageW = Math.max(72.0, iw * k);
            g.pageH = Math.max(72.0, ih * k);
        } else {
            double a = sizeMode == PdfWriter.SIZE_LETTER ? 612.0 : 595.276;
            double b = sizeMode == PdfWriter.SIZE_LETTER ? 792.0 : 841.89;
            if (iw > ih) {
                g.pageW = b;
                g.pageH = a;
            } else {
                g.pageW = a;
                g.pageH = b;
            }
        }
        g.scale = Math.min(g.pageW / iw, g.pageH / ih);
        g.ox = (g.pageW - iw * g.scale) / 2.0;
        g.oy = (g.pageH - ih * g.scale) / 2.0;
        return g;
    }

    // ------------------------------------------------------------------ hằng số

    /** Cạnh dài của ảnh phân tích (dò đường kẻ, hình). */
    static final int ANALYSIS_LONG = 1000;
    /** Ngưỡng mực của đường kẻ trên ảnh phân tích: tối hơn 0,80 nền giấy. */
    static final int RULE_Q = 204;
    /** Dung sai lưới theo cỡ chữ (điểm ảnh đầy đủ): gộp vị trí, nối đoạn đứt, coi là chạm nhau. */
    static final double SNAP_K = 0.40, JOIN_K = 1.0, TOUCH_K = 0.65;
    /** Một cạnh ô lưới được coi là có kẻ khi đường kẻ phủ >= 72% cạnh. */
    static final double EDGE_COVER = 0.72;
    /** Hộp dòng cao 1,125 cỡ chữ: đường chân chữ ở 80% hộp trong cả Word lẫn LibreOffice (Times New Roman). */
    static final double LINE_K = (WordFont.ASCENT - WordFont.DESCENT) / 0.6;
    /** Lề trong tối đa của ô bảng (pt). */
    static final double MAX_CELL_MARGIN = 5.4;
    /** Hạ cỡ chữ của dòng quá sát dòng bên cạnh để bước dòng bằng ít nhất FIT_PITCH lần cỡ chữ. */
    static final double FIT_PITCH = 1.03;
    /** Phông gốc rộng hơn Times New Roman: cỡ chữ theo bề rộng / cỡ chữ theo chiều cao lớn hơn mức này. */
    static final double WIDE_FONT = 1.03;
    /** Từ in đậm: bề dày nét / cỡ chữ gấp ngần này lần trung vị của trang (từ toàn chữ hoa: nét vốn dày hơn chữ thường). */
    static final double BOLD_CUT = 1.20, BOLD_CUT_CAPS = 1.26;
    static final int MAX_PICTURES = 160;
    /** Từ có độ tin cậy thấp hơn mức này coi như không đọc được. */
    static final float MIN_CONF = 0.5f;
    /**
     * Từ đọc được ở lượt nhận dạng lại (trên ảnh chỉ còn mực chữ chưa đọc được, thường là chữ viết tay): chấp nhận độ tin
     * cậy thấp hơn — vùng đó chắc chắn có chữ, chữ đọc chưa chắc (sửa được) vẫn hơn ô trống / hình.
     */
    static final float MIN_CONF_CELL = 0.3f;
    /** Số dòng của bộ nhận dạng lớn hơn mức này (dữ liệu hỏng) giữ nguyên, không dời theo lượt (không tràn số). */
    static final int LINE_LIMIT = 1 << 20;

    static long rnd(double v) {
        return (long) Math.floor(v + 0.5);
    }

    static double r20(double v) {
        return rnd(v * 20.0) / 20.0;
    }

    /** Giãn chữ dưới độ phân giải hữu ích của Word coi như 0. */
    static double quant(double v) {
        double q = r20(v);
        return Math.abs(q) < 0.075 ? 0.0 : q;
    }

    static double clampD(double v, double lo, double hi) {
        return v < lo ? lo : (v > hi ? hi : v);
    }

    // ------------------------------------------------------------------ cấu trúc làm việc

    /** Từ đang xử lý: khung mực đo trên ảnh + các số đo. */
    static final class W {
        String text;
        int glyphs, idx, line, pass;
        /** Từ của bộ nhận dạng sinh ra từ này (splitAcrossRules tách từ đó rồi phân tích lại). */
        Word src;
        /** Không gọt ký tự đầu / cuối (phần của từ đã tách tại đường kẻ dọc của bảng). */
        boolean keepEnds;
        float conf = 1f;
        /** Khung của bộ nhận dạng (ảnh gốc). */
        double ox0, oy0, ox1, oy1;
        /** Khung mực (toạ độ đã khử nghiêng). */
        double x0, y0, x1, y1;
        /** Đường chân chữ (đã khử nghiêng); NaN nếu không đo được. */
        double base = Double.NaN;
        /** Cỡ chữ (em, điểm ảnh) đo theo chiều cao thân chữ; 0 nếu không đo được. */
        double emH;
        /** Bề dày nét (điểm ảnh); 0 nếu không đo được. */
        double stroke;
        /** Độ "sắc" của hình chiếu mực theo cột khi để nguyên (sh0) và khi nắn nghiêng 0,14 / 0,27 (chữ nghiêng). */
        double sh0, sh1, sh2;
        boolean colored, bold, italic, underline, drop;
        /** Hàng dưới cùng của nét gạch chân tìm thấy khi đo từ (underlineRows); 0: không có. */
        double ulBot;
        /** "Từ" dòng chấm do findLeaders thêm (không đo kiểu chữ: đậm / nghiêng theo chữ bên cạnh). */
        boolean leader;
        int color;
        /** Số điểm mực trong khung mực (không tính đường kẻ); -1: chưa đo. */
        int inkN = -1;
        int table = -1, cell = -1;
        /** Số đo Times New Roman của từ (1/2048 em) theo kiểu đang chọn. */
        int adv, lsb, rsb;
    }

    /** Đường kẻ (điểm ảnh đầy đủ): ngang thì pos = y, a..b = x. */
    static final class Seg {
        boolean h;
        double pos, a, b, t, slope;
        boolean drop;
        double longest;
        /** Màu mực của nét (tỷ phần đỏ / lục của tâm nét, độ sáng trung bình 0..255); kr < 0: không đo. */
        double kr = -1, kg, kl;
        /** Chỉ số (1..) của các đường kẻ trên ảnh phân tích tạo nên đoạn này (hKeep / vKeep). */
        int[] ids;
        /** Tâm nét lệch nhiều khỏi đường thẳng / đường cong trơn (chữ viết tay vắt qua, cung con dấu...). */
        boolean crooked;
        /** Khúc nối của một đường kẻ dài (nhận nhờ thẳng hàng với đường đó): không xét như nét chữ. */
        boolean joined;
    }

    static final class TCell {
        int c0, c1, r0, r1;
        double x0, y0, x1, y1;
        double bTop, bLeft, bBottom, bRight;
        final ArrayList<W> words = new ArrayList<>();
        final ArrayList<Row> rows = new ArrayList<>();
    }

    static final class Tbl {
        double[] xs, ys, hT, vT;
        int cols, rows;
        int[] owner;
        final ArrayList<TCell> cells = new ArrayList<>();
        final ArrayList<Seg> extra = new ArrayList<>();
        double x0, y0, x1, y1;
    }

    /** Một khúc của dòng chữ (các từ liền nhau, không cách nhau bằng khoảng trống lớn): có kiểu chữ riêng. */
    static final class Part {
        final ArrayList<W> ws = new ArrayList<>();
        double x0, x1;
        /** Em theo bề rộng / chiều cao (điểm ảnh), cỡ chữ đã chọn (pt). */
        double emW, emH, size;
        int glyphs;
        boolean bold, italic;
        /** Mọi từ đều từ lượt nhận dạng lại (chữ viết tay): chữ thường, cỡ không quá cỡ chữ chính của trang. */
        boolean reread;
        /** Cỡ chữ đã hạ xuống vừa bước dòng (fitPitch): bù bề rộng bằng giãn chữ nhiều hơn mức thường. */
        boolean fit;
        /** Số ký tự của các từ dùng để đo cỡ chữ (bỏ chữ viết tay cạnh chữ in, dòng chấm cạnh chữ khác: xem sized). */
        int sg;
        /** Không đo được cỡ chữ (chỉ có dấu gạch / dòng điền): lấy cỡ của khúc bên cạnh hoặc cỡ chính của trang. */
        boolean sizeless;
        int color;
    }

    /** Một dòng chữ (các từ cùng hàng trong một vùng chứa), chia thành các khúc cách nhau bằng tab. */
    static final class Row {
        final ArrayList<W> ws = new ArrayList<>();
        final ArrayList<Part> parts = new ArrayList<>();
        double x0, x1, y0, y1;
        /** Đường chân chữ (điểm ảnh); cỡ chữ lớn nhất của các khúc (pt); khoảng cách tới dòng gần nhất (pt, 0: không có). */
        double base, size, pitch;
        int glyphs;
    }

    /** Kết quả phân tích một trang; giữ dữ liệu ảnh để cắt hình cho tới khi gọi release(). */
    public static final class Result {
        public WordDoc.Page page = new WordDoc.Page();
        /** Góc nghiêng đã khử (radian) và số bảng / dòng tìm được (để kiểm thử). */
        public double skew;
        public int tables, lines;
        int[] px;
        int w, h, tq;
        byte[] lq, cls;
        Enhancer.Bg bg;
        ArrayList<W> words;
        /** Ảnh phân tích (k điểm ảnh gốc mỗi chiều): cụm mực chữ cần nhận dạng lại, đường kẻ đã nhận (nới 1 điểm). */
        int k = 1, aw, ah;
        byte[] reread, rule;
        /** Số cụm mực chữ chưa đọc được (cần nhận dạng lại). */
        public int rereadN;

        /**
         * Ảnh để nhận dạng lại (lượt 2, các từ trả về đặt Word.pass = 1 rồi phân tích lại cùng các từ lượt đầu): nền trắng,
         * chỉ còn các cụm mực chữ chưa đọc được — đường kẻ đã nhận và nét các từ đã đọc được xoá trắng (chữ viết tay đè lên
         * đường kẻ ô bảng làm bộ nhận dạng bỏ sót cả dòng), nền chuẩn hoá về trắng. Cùng kích thước ảnh trang (ARGB);
         * null nếu không có cụm nào.
         */
        public int[] rereadImage() {
            if (reread == null || rule == null || px == null || rereadN == 0) return null;
            int[] out = new int[w * h];
            java.util.Arrays.fill(out, 0xFFFFFFFF);
            float[] rowR = new float[w], rowG = new float[w], rowB = new float[w];
            boolean any = false;
            for (int y = 0; y < h; y++) {
                int ay = y / k;
                if (ay >= ah) break;
                boolean rowAny = false;
                for (int ax = 0; ax < aw && !rowAny; ax++) rowAny = reread[ay * aw + ax] != 0;
                if (!rowAny) continue;
                bg.row(y, rowR, rowG, rowB);
                for (int x = 0; x < w; x++) {
                    int ax = x / k;
                    if (ax >= aw) break;
                    int ai = ay * aw + ax;
                    if (reread[ai] == 0 || rule[ai] != 0) continue;
                    int c = px[y * w + x];
                    int r = (int) (((c >> 16) & 255) * 255f / Math.max(1f, rowR[x]) + 0.5f);
                    int g = (int) (((c >> 8) & 255) * 255f / Math.max(1f, rowG[x]) + 0.5f);
                    int b = (int) ((c & 255) * 255f / Math.max(1f, rowB[x]) + 0.5f);
                    if (r > 255) r = 255;
                    if (g > 255) g = 255;
                    if (b > 255) b = 255;
                    out[y * w + x] = 0xFF000000 | (r << 16) | (g << 8) | b;
                    any = true;
                }
            }
            if (!any) return null;
            if (words != null) {
                for (W wd : words) {
                    if (wd.drop) continue;
                    int ax0 = Math.max(0, (int) Math.floor(wd.ox0) - 2), ay0 = Math.max(0, (int) Math.floor(wd.oy0) - 2);
                    int ax1 = Math.min(w, (int) Math.ceil(wd.ox1) + 2), ay1 = Math.min(h, (int) Math.ceil(Math.max(wd.oy1, wd.ulBot)) + 2);
                    for (int y = ay0; y < ay1; y++) {
                        for (int x = ax0; x < ax1; x++) {
                            int i = y * w + x;
                            if ((lq[i] & 255) < 235 && (wd.colored || (cls[i] & 1) == 0)) out[i] = 0xFFFFFFFF;
                        }
                    }
                }
            }
            return out;
        }

        /**
         * Điểm ảnh ARGB của hình `pic` (kích thước (px1-px0) x (py1-py0)): cắt từ ảnh trang, chuẩn hoá nền về trắng,
         * xoá nét chữ đen của các từ đã nhận dạng nằm trong vùng (chữ đó đã thành chữ Word — không để bóng chữ phía sau).
         */
        public int[] picture(WordDoc.Pic pic) {
            int x0 = pic.px0, y0 = pic.py0, x1 = pic.px1, y1 = pic.py1;
            int pw = Math.max(1, x1 - x0), ph = Math.max(1, y1 - y0);
            int[] out = new int[pw * ph];
            if (px == null) {
                java.util.Arrays.fill(out, 0xFFFFFFFF);
                return out;
            }
            float[] rowR = new float[w], rowG = new float[w], rowB = new float[w];
            for (int y = y0; y < y1; y++) {
                bg.row(y, rowR, rowG, rowB);
                for (int x = x0; x < x1; x++) {
                    int c = px[y * w + x];
                    int r = (int) (((c >> 16) & 255) * 255f / Math.max(1f, rowR[x]) + 0.5f);
                    int g = (int) (((c >> 8) & 255) * 255f / Math.max(1f, rowG[x]) + 0.5f);
                    int b = (int) ((c & 255) * 255f / Math.max(1f, rowB[x]) + 0.5f);
                    if (r > 255) r = 255;
                    if (g > 255) g = 255;
                    if (b > 255) b = 255;
                    out[(y - y0) * pw + (x - x0)] = 0xFF000000 | (r << 16) | (g << 8) | b;
                }
            }
            if (words != null) {
                for (W wd : words) {
                    if (wd.drop) continue;
                    int ax0 = Math.max(x0, (int) Math.floor(wd.ox0) - 2), ay0 = Math.max(y0, (int) Math.floor(wd.oy0) - 2);
                    int ax1 = Math.min(x1, (int) Math.ceil(wd.ox1) + 2), ay1 = Math.min(y1, (int) Math.ceil(Math.max(wd.oy1, wd.ulBot)) + 2);
                    for (int y = ay0; y < ay1; y++) {
                        for (int x = ax0; x < ax1; x++) {
                            int i = y * w + x;
                            // nét của từ đã thành chữ Word -> trắng: từ mực đen thì chỉ xoá nét đen (giữ mực màu của con
                            // dấu / chữ ký vắt qua), từ mực màu thì xoá mọi nét trong khung
                            if ((lq[i] & 255) < 235 && (wd.colored || (cls[i] & 1) == 0)) out[(y - y0) * pw + (x - x0)] = 0xFFFFFFFF;
                        }
                    }
                }
            }
            return out;
        }

        public void release() {
            px = null;
            lq = null;
            cls = null;
            bg = null;
            words = null;
            reread = null;
            rule = null;
        }
    }

    /** Trang chỉ gồm ảnh trang (khi không nhận dạng được chữ / phân tích lỗi): một hình phủ kín vùng ảnh. */
    public static WordDoc.Page picturePage(int w, int h, int sizeMode) {
        Geometry g = geometry(w, h, sizeMode);
        WordDoc.Page page = new WordDoc.Page();
        page.width = g.pageW;
        page.height = g.pageH;
        WordDoc.Pic p = new WordDoc.Pic();
        p.x = g.ox;
        p.y = g.oy;
        p.w = w * g.scale;
        p.h = h * g.scale;
        p.px0 = 0;
        p.py0 = 0;
        p.px1 = w;
        p.py1 = h;
        page.pics.add(p);
        return page;
    }

    // ================================================================== phân tích

    /** Trạng thái dùng chung trong một lần phân tích. */
    static final class Scan {
        int[] px;
        int w, h, tq;
        byte[] lq, cls;
        /** Ảnh phân tích: k điểm ảnh gốc mỗi chiều cho một điểm; amin = độ sáng nhỏ nhất của khối. */
        int k, aw, ah;
        byte[] amin;
        /** Chỉ số (1..) đường kẻ ngang / dọc đã nhận tại từng điểm ảnh phân tích (0: không). */
        int[] hId, vId;
        boolean[] hKeep, vKeep;
        /** Cỡ chữ điển hình (điểm ảnh đầy đủ). */
        double hc;
        /** Khử nghiêng: quay quanh tâm trang góc -skew. */
        double cs = 1, sn = 0, cx, cy;

        boolean ink(int x, int y) {
            return (lq[y * w + x] & 255) < tq;
        }

        /** Mực của chữ tại (x, y): không tính đường kẻ đã nhận; noColor: không tính mực màu (nét bút / con dấu vắt qua chữ đen). */
        boolean textInk(int x, int y, boolean noColor) {
            int i = y * w + x;
            if ((lq[i] & 255) >= tq) return false;
            if (noColor && (cls[i] & 1) != 0) return false;
            return !onRule(x, y);
        }

        /**
         * Mực để đo KHUNG của từ: như textInk, thêm lõi mực màu nhạt (chữ in đỏ / viết bút xanh nét mảnh, ảnh nhỏ bị mờ:
         * chân chữ "1", nét chéo "7" nhạt hơn ngưỡng mực nhưng vẫn rõ màu) khi không loại mực màu.
         */
        boolean boxInk(int x, int y, boolean noColor) {
            if (textInk(x, y, noColor)) return true;
            if (noColor) return false;
            int i = y * w + x;
            return (cls[i] & 1) != 0 && !onRule(x, y);
        }

        /** Điểm (x, y) thuộc một đường kẻ đã nhận (theo ảnh phân tích). */
        boolean onRule(int x, int y) {
            int ax = x / k, ay = y / k;
            if (ax >= aw || ay >= ah) return false;
            int i = ay * aw + ax;
            int a = hId[i], b = vId[i];
            return (a > 0 && hKeep[a]) || (b > 0 && vKeep[b]);
        }

        double rx(double x, double y) {
            return cx + (x - cx) * cs + (y - cy) * sn;
        }

        double ry(double x, double y) {
            return cy - (x - cx) * sn + (y - cy) * cs;
        }
    }

    /** Bộ sửa chính tả áp cho chữ của bộ nhận dạng (null: không sửa). */
    private static volatile VietSpell speller;

    /** Đặt bộ sửa chính tả cho các lần phân tích sau (null: không sửa). */
    public static void setSpeller(VietSpell s) {
        speller = s;
    }

    public static VietSpell getSpeller() {
        return speller;
    }

    /**
     * Phân tích trang. px: ảnh trang ARGB w x h (ảnh kết quả đã nắn phẳng / lọc); words: các từ đã nhận dạng;
     * sizeMode: khổ giấy (PdfWriter.SIZE_*). Không bao giờ ném lỗi do dữ liệu xấu: tệ nhất trả về trang chỉ có ảnh.
     * Có bộ sửa chính tả (setSpeller) thì chữ của các từ được sửa MỘT lần ở đây, trước mọi bước đo / dàn trang (kể cả lượt
     * phân tích lại sau khi tách từ vắt qua đường kẻ): từ được sửa là bản sao, các đối tượng Word của người gọi giữ nguyên.
     */
    public static Result analyze(int[] px, int w, int h, List<Word> words, int sizeMode) {
        VietSpell sp = speller;
        if (sp != null && words != null) words = spell(sp, words);
        return analyze(px, w, h, words, sizeMode, 0);
    }

    static final Comparator<Word> SPELL_ORDER = new Comparator<Word>() {
        @Override
        public int compare(Word a, Word b) {
            return Float.compare(Math.min(a.x0, a.x1), Math.min(b.x0, b.x1));
        }
    };

    /**
     * Sửa chính tả chữ của các từ: gom theo dòng của bộ nhận dạng (cùng lượt, cùng số dòng; không biết dòng thì mỗi từ một
     * dòng), mỗi dòng theo thứ tự trái sang phải; trả về danh sách mới cùng thứ tự, từ được sửa thay bằng bản sao.
     */
    public static List<Word> spell(VietSpell sp, List<Word> words) {
        int n = words.size();
        ArrayList<ArrayList<Integer>> groups = new ArrayList<>();
        java.util.HashMap<Long, Integer> byLine = new java.util.HashMap<>();
        for (int i = 0; i < n; i++) {
            Word o = words.get(i);
            if (o == null || o.text == null) continue;
            int g;
            if (o.line >= 0 && o.line < LINE_LIMIT) {
                long key = ((long) o.pass << 32) | o.line;
                Integer old = byLine.get(key);
                if (old == null) {
                    g = groups.size();
                    byLine.put(key, g);
                    groups.add(new ArrayList<Integer>());
                } else {
                    g = old;
                }
            } else {
                g = groups.size();
                groups.add(new ArrayList<Integer>());
            }
            groups.get(g).add(i);
        }
        String[][] lines = new String[groups.size()][];
        int[][] idx = new int[groups.size()][];
        for (int g = 0; g < groups.size(); g++) {
            ArrayList<Integer> gi = groups.get(g);
            // thứ tự trái sang phải; bằng nhau giữ thứ tự của bộ nhận dạng (sắp xếp ổn định)
            ArrayList<Word> ws = new ArrayList<>();
            for (int i : gi) ws.add(words.get(i));
            Integer[] order = new Integer[gi.size()];
            for (int k = 0; k < order.length; k++) order[k] = k;
            final ArrayList<Word> fws = ws;
            java.util.Arrays.sort(order, new Comparator<Integer>() {
                @Override
                public int compare(Integer a, Integer b) {
                    int c = SPELL_ORDER.compare(fws.get(a), fws.get(b));
                    return c != 0 ? c : Integer.compare(a, b);
                }
            });
            lines[g] = new String[order.length];
            idx[g] = new int[order.length];
            for (int k = 0; k < order.length; k++) {
                idx[g][k] = gi.get(order[k]);
                lines[g][k] = words.get(idx[g][k]).text;
            }
        }
        String[][] fixed = sp.correctLines(lines);
        ArrayList<Word> out = new ArrayList<>(words);
        for (int g = 0; g < lines.length; g++) {
            for (int k = 0; k < lines[g].length; k++) {
                String t = fixed[g][k];
                if (t == null || t.equals(lines[g][k])) continue;
                Word o = words.get(idx[g][k]);
                Word c = new Word(t, o.x0, o.y0, o.x1, o.y1, o.line);
                c.conf = o.conf;
                c.pass = o.pass;
                c.keepEnds = o.keepEnds;
                out.set(idx[g][k], c);
            }
        }
        return out;
    }

    /** depth 1: lượt phân tích lại sau khi đã tách các từ vắt qua đường kẻ dọc của bảng (không tách thêm). */
    static Result analyze(int[] px, int w, int h, List<Word> words, int sizeMode, int depth) {
        Result res = new Result();
        Geometry g = geometry(w, h, sizeMode);
        res.page.width = g.pageW;
        res.page.height = g.pageH;
        if (px == null || w < 32 || h < 32 || px.length < w * h) return res;
        Scan s = new Scan();
        s.px = px;
        s.w = w;
        s.h = h;
        s.cx = w / 2.0;
        s.cy = h / 2.0;
        int n = w * h;
        Enhancer.Bg bg = Enhancer.backgroundFine(px, w, h, null);
        s.lq = new byte[n];
        s.cls = new byte[n];
        Flatten.normalize(px, w, h, bg, s.lq, s.cls);
        int mode = Flatten.inkMode(s.lq, w, h);
        s.tq = Flatten.SEED_Q;
        if (mode >= 0) s.tq = Math.max(Flatten.SEED_Q, Math.min(Flatten.SEED_MAX_Q, mode + Flatten.SEED_OFFSET_Q));
        int inkLevel = mode >= 0 ? mode : 60;
        res.px = px;
        res.w = w;
        res.h = h;
        res.tq = s.tq;
        res.lq = s.lq;
        res.cls = s.cls;
        res.bg = bg;

        // ---- các từ: bỏ từ rỗng / khung hỏng
        ArrayList<W> ws = new ArrayList<>();
        if (words != null) {
            // số dòng của bộ nhận dạng chỉ có nghĩa trong MỘT lượt (lượt nhận dạng lại đếm dòng lại từ 1): dời số dòng của
            // lượt 2 ra sau mọi dòng của lượt đầu, không thì estimateSkew gộp dòng chữ viết tay với dòng chữ in cùng số
            // (khớp đường thẳng qua hai dòng cách xa nhau -> trang nghiêng không được khử nghiêng)
            int lineBase = 0;
            for (Word o : words) {
                if (o != null && o.pass == 0 && o.line >= lineBase && o.line < LINE_LIMIT) lineBase = o.line + 1;
            }
            int idx = 0;
            for (Word o : words) {
                if (o == null || o.text == null) continue;
                String t = o.text.trim();
                if (t.length() == 0) continue;
                double x0 = Math.min(o.x0, o.x1), x1 = Math.max(o.x0, o.x1), y0 = Math.min(o.y0, o.y1), y1 = Math.max(o.y0, o.y1);
                if (!(x1 - x0 >= 1.0) || !(y1 - y0 >= 2.0)) continue;
                if (x1 <= 0 || y1 <= 0 || x0 >= w || y0 >= h) continue;
                if (o.conf < (o.pass > 0 ? MIN_CONF_CELL : MIN_CONF)) continue;
                W wd = new W();
                wd.text = t;
                wd.glyphs = Math.max(1, WordFont.glyphCount(t));
                wd.ox0 = Math.max(0.0, x0);
                wd.oy0 = Math.max(0.0, y0);
                wd.ox1 = Math.min(w, x1);
                wd.oy1 = Math.min(h, y1);
                wd.line = o.pass > 0 && o.line >= 0 && o.line < LINE_LIMIT ? o.line + lineBase : o.line;
                wd.conf = o.conf;
                wd.pass = o.pass;
                wd.src = o;
                wd.keepEnds = o.keepEnds;
                wd.idx = idx++;
                ws.add(wd);
            }
        }
        dedupeWords(ws);
        res.words = ws;
        if (ws.isEmpty()) {
            // không nhận dạng được chữ nào: giữ nguyên trang dưới dạng một hình
            WordDoc.Page pp = picturePage(w, h, sizeMode);
            res.page.pics.addAll(pp.pics);
            return res;
        }

        // ---- ảnh phân tích + đường kẻ
        ArrayList<Seg> segs = findSegs(s, ws, inkLevel);

        // ---- đo từng từ trên ảnh gốc
        for (W wd : ws) measureWord(s, wd, inkLevel);
        dropRuleJunk(s, ws, segs, inkLevel);
        findLeaders(s, ws, inkLevel);

        // ---- khử nghiêng
        double skew = estimateSkew(s, ws, segs);
        res.skew = skew;
        // StrictMath (fdlibm): kết quả giống hệt trên mọi máy — Math.sin / cos của từng JVM được phép lệch 1 ulp, bản Swift
        // (JavaNum) không thể trùng từng bit với chúng
        s.cs = StrictMath.cos(skew);
        s.sn = StrictMath.sin(skew);
        for (Seg sg : segs) deskewSeg(s, sg);
        for (W wd : ws) deskewWord(s, wd);

        // ---- bảng
        ArrayList<Seg> loose = new ArrayList<>();
        ArrayList<Tbl> tables = detectTables(s, segs, loose);
        // từ vắt qua đường kẻ dọc giữa hai ô (chữ viết tay hai cột liền nhau đọc thành một từ): tách rồi phân tích lại
        if (depth == 0 && !tables.isEmpty()) {
            ArrayList<Word> split = splitAcrossRules(s, ws, tables, words);
            if (split != null) return analyze(px, w, h, split, sizeMode, 1);
        }
        // từ -> ô bảng
        for (W wd : ws) {
            if (wd.drop) continue;
            double mx = (wd.x0 + wd.x1) / 2.0, my = (wd.y0 + wd.y1) / 2.0;
            for (int ti = 0; ti < tables.size() && wd.table < 0; ti++) {
                Tbl t = tables.get(ti);
                int ci = cellOfPoint(t, mx, my);
                if (ci >= 0) {
                    wd.table = ti;
                    wd.cell = ci;
                    t.cells.get(ci).words.add(wd);
                }
            }
        }
        // từ của lượt nhận dạng lại có khung mực cao quá 2,6 lần cỡ chữ của trang: bộ nhận dạng đọc bừa một nét lớn (chữ ký,
        // nét gạch) -> bỏ
        double emPage = typicalEm(ws);
        for (W wd : ws) {
            if (wd.drop || wd.pass == 0) continue;
            if (emPage > 0 && wd.y1 - wd.y0 > 2.6 * emPage) wd.drop = true;
            if (wd.drop && wd.table >= 0) {
                tables.get(wd.table).cells.get(wd.cell).words.remove(wd);
                wd.table = -1;
                wd.cell = -1;
            }
        }
        // khung không có chữ (quanh một hình...) là hình vẽ, không phải bảng
        for (int ti = tables.size() - 1; ti >= 0; ti--) {
            Tbl t = tables.get(ti);
            if (t.cells.size() != 1 || !t.cells.get(0).words.isEmpty()) continue;
            TCell c = t.cells.get(0);
            if (c.bTop > 0) loose.add(seg(true, c.y0, c.x0, c.x1, c.bTop));
            if (c.bBottom > 0) loose.add(seg(true, c.y1, c.x0, c.x1, c.bBottom));
            if (c.bLeft > 0) loose.add(seg(false, c.x0, c.y0, c.y1, c.bLeft));
            if (c.bRight > 0) loose.add(seg(false, c.x1, c.y0, c.y1, c.bRight));
            tables.remove(ti);
            for (W wd : ws) if (wd.table > ti) wd.table--;
        }
        for (Tbl t : tables) loose.addAll(t.extra);
        res.tables = tables.size();

        // ---- dòng chữ
        ArrayList<W> free = new ArrayList<>();
        for (W wd : ws) if (!wd.drop && wd.table < 0) free.add(wd);
        ArrayList<Row> freeRows = chainRows(free, tables);
        ArrayList<Row> allRows = new ArrayList<>(freeRows);
        for (Tbl t : tables) {
            for (TCell c : t.cells) {
                c.rows.addAll(chainRows(c.words, null));
                allRows.addAll(c.rows);
            }
        }
        res.lines = allRows.size();
        styleRows(allRows, g);
        fitPitch(freeRows, tables, allRows, g);
        loose = applyUnderlines(s, freeRows, loose, g);

        // ---- dựng trang
        WordDoc.Page page = res.page;
        ArrayList<WordDoc.Block> tableBlocks = new ArrayList<>();
        for (Tbl t : tables) tableBlocks.add(tableBlock(t, g));
        layoutFree(page, freeRows, tableBlocks, g);
        for (Seg sg : loose) {
            if (sg.drop) continue;
            double len = sg.b - sg.a;
            if (len < (sg.h ? 3.0 : 4.0) * s.hc) continue;
            WordDoc.Rule r = new WordDoc.Rule();
            r.horiz = sg.h;
            r.pos = (sg.h ? g.oy : g.ox) + sg.pos * g.scale;
            r.a = (sg.h ? g.ox : g.oy) + sg.a * g.scale;
            r.b = (sg.h ? g.ox : g.oy) + sg.b * g.scale;
            r.t = Math.max(0.25, sg.t * g.scale);
            page.rules.add(r);
        }
        if (s.aw >= 16 && s.ah >= 16) {
            // đường kẻ đã nhận (nới 1 điểm ảnh phân tích): xoá khỏi ảnh nhận dạng lại
            int aw = s.aw, ah = s.ah;
            byte[] rm = new byte[aw * ah];
            for (int y = 0; y < ah; y++) {
                for (int x = 0; x < aw; x++) {
                    int i = y * aw + x, a = s.hId[i], b = s.vId[i];
                    if (!((a > 0 && s.hKeep[a]) || (b > 0 && s.vKeep[b]))) continue;
                    for (int yy = Math.max(0, y - 1); yy <= Math.min(ah - 1, y + 1); yy++) {
                        for (int xx = Math.max(0, x - 1); xx <= Math.min(aw - 1, x + 1); xx++) rm[yy * aw + xx] = 1;
                    }
                }
            }
            res.k = s.k;
            res.aw = aw;
            res.ah = ah;
            res.rule = rm;
        }
        findPictures(s, ws, tables, page, g, res);
        return res;
    }

    /**
     * Dọn các khung từ chồng nhau do bộ nhận dạng trả về: hai khung gần trùng nhau (IoU >= 0,5) là một từ bị trả hai lần
     * -> giữ từ tin cậy hơn; một khung quá rộng trùm lên khung của từ bên cạnh thì cắt bớt về phía mà nội dung của nó
     * (theo bề rộng tự nhiên) không với tới; chồng nhau thật sự thì giữ từ tin cậy hơn.
     */
    static void dedupeWords(ArrayList<W> ws) {
        int n = ws.size();
        if (n > 6000) return;
        boolean[] dead = new boolean[n];
        for (int i = 0; i < n; i++) {
            for (int j = i + 1; j < n && !dead[i]; j++) {
                if (dead[j]) continue;
                W a = ws.get(i), b = ws.get(j);
                double ox = Math.min(a.ox1, b.ox1) - Math.max(a.ox0, b.ox0);
                if (ox <= 0) continue;
                double oy = Math.min(a.oy1, b.oy1) - Math.max(a.oy0, b.oy0);
                double ha = a.oy1 - a.oy0, hb = b.oy1 - b.oy0;
                if (oy < 0.5 * Math.min(ha, hb)) continue;
                double wa = a.ox1 - a.ox0, wb = b.ox1 - b.ox0;
                double inter = ox * oy, uni = wa * ha + wb * hb - inter;
                boolean aBetter = a.conf > b.conf || (a.conf == b.conf && a.glyphs >= b.glyphs);
                if (inter >= 0.5 * uni) {
                    if (aBetter) dead[j] = true;
                    else dead[i] = true;
                    continue;
                }
                if (ox < 0.5 * Math.min(wa, wb)) continue;
                // khung rộng hơn (big) trùm lên khung kia (small)
                W big = wa >= wb ? a : b, small = wa >= wb ? b : a;
                double em = (big.oy1 - big.oy0) / 0.95;
                double nat = WordFont.advanceUnits(big.text, WordFont.REGULAR) / WordFont.UPM * em;
                double sc = (small.ox0 + small.ox1) / 2.0;
                if (sc > big.ox0 + 0.9 * nat && small.ox0 - 1.0 > big.ox0 + 2.0) {
                    big.ox1 = Math.min(big.ox1, small.ox0 - 1.0);
                } else if (sc < big.ox1 - 0.9 * nat && small.ox1 + 1.0 < big.ox1 - 2.0) {
                    big.ox0 = Math.max(big.ox0, small.ox1 + 1.0);
                } else if (aBetter) {
                    dead[j] = true;
                } else {
                    dead[i] = true;
                }
            }
        }
        for (int i = n - 1; i >= 0; i--) if (dead[i]) ws.remove(i);
    }

    static Seg seg(boolean h, double pos, double a, double b, double t) {
        Seg sg = new Seg();
        sg.h = h;
        sg.pos = pos;
        sg.a = a;
        sg.b = b;
        sg.t = t;
        sg.longest = b - a;
        return sg;
    }

    // ================================================================== đường kẻ

    /** Ảnh phân tích, cỡ chữ, đường kẻ ngang / dọc đã kiểm ở độ phân giải đầy đủ (toạ độ ảnh gốc). */
    static ArrayList<Seg> findSegs(Scan s, ArrayList<W> ws, int inkLevel) {
        int w = s.w, h = s.h;
        int L = Math.max(w, h);
        int k = Math.max(1, Math.round(L / (float) ANALYSIS_LONG));
        int aw = w / k, ah = h / k;
        s.k = k;
        s.aw = aw;
        s.ah = ah;
        int nA = aw * ah;
        byte[] amin = new byte[nA], strict = new byte[nA], rule = new byte[nA];
        for (int y = 0; y < ah; y++) {
            for (int x = 0; x < aw; x++) {
                int mn = 255;
                for (int dy = 0; dy < k; dy++) {
                    int o = (y * k + dy) * w + x * k;
                    for (int dx = 0; dx < k; dx++) {
                        int q = s.lq[o + dx] & 255;
                        if (q < mn) mn = q;
                    }
                }
                amin[y * aw + x] = (byte) mn;
                if (mn < s.tq) strict[y * aw + x] = 1;
                if (mn < RULE_Q) rule[y * aw + x] = 1;
            }
        }
        s.amin = amin;
        s.hId = new int[nA];
        s.vId = new int[nA];
        ArrayList<Seg> out = new ArrayList<>();
        if (aw < 16 || ah < 16) {
            s.hKeep = new boolean[1];
            s.vKeep = new boolean[1];
            s.hc = wordHeight(ws, 12.0);
            return out;
        }
        int[] lab = new int[nA], queue = new int[nA];
        float[] wOut = new float[1];
        float hcA = Flatten.textHeight(strict, aw, ah, lab, queue, wOut);
        // cỡ chữ: theo thành phần liên thông; trang quá ít chữ thì theo khung của bộ nhận dạng
        double hc = hcA > 0 ? hcA * k : wordHeight(ws, 12.0 * k);
        s.hc = Math.max(4.0, hc);
        float hcU = (float) (s.hc / k);
        int tmax = Math.max(2, Math.round(hcU * 0.35f));
        int[] hrn = new int[nA], vrn = new int[nA];
        Flatten.runLengths(rule, aw, ah, hrn, vrn);
        byte[] th = new byte[nA], tv = new byte[nA];
        for (int i = 0; i < nA; i++) {
            if (rule[i] == 0) continue;
            if (vrn[i] <= tmax || hrn[i] >= 3 * tmax) th[i] = 1;
            if (hrn[i] <= tmax || vrn[i] >= 3 * tmax) tv[i] = 1;
        }
        Flatten.Rules hs = new Flatten.Rules(), vs = new Flatten.Rules();
        Flatten.findRules(th, amin, aw, ah, true, Math.max(6, Math.round(2.5f * hcU)), tmax, lab, queue, s.hId, hs);
        Flatten.findRules(tv, amin, aw, ah, false, Math.max(6, Math.round(2.0f * hcU)), tmax, lab, queue, s.vId, vs);
        s.hKeep = new boolean[hs.n + 1];
        s.vKeep = new boolean[vs.n + 1];
        int maxThick = (tmax + 2) * k;
        ArrayList<Seg> crooked = new ArrayList<>();
        for (int r = 0; r < hs.n; r++) {
            Seg sg = refine(s, hs, r, true, maxThick, inkLevel);
            if (sg != null) {
                sg.ids = new int[]{r + 1};
                if (sg.crooked) {
                    crooked.add(sg);
                } else {
                    s.hKeep[r + 1] = true;
                    out.add(sg);
                }
            }
        }
        for (int r = 0; r < vs.n; r++) {
            Seg sg = refine(s, vs, r, false, maxThick, inkLevel);
            if (sg != null) {
                sg.ids = new int[]{r + 1};
                if (sg.crooked) {
                    crooked.add(sg);
                } else {
                    s.vKeep[r + 1] = true;
                    out.add(sg);
                }
            }
        }
        // khúc đường kẻ bị chữ viết tay vắt qua nhiều chỗ (tâm nét lệch theo nét chữ) hoặc bị gãy ở nếp gấp: nhận khi gần
        // thẳng hàng (trong dung sai lưới) với một đường kẻ dài đã nhận và nối tiếp nó (cùng một đường kẻ của bảng)
        int nStraight = out.size();
        for (Seg c : crooked) {
            double mid = (c.a + c.b) / 2.0;
            for (int i = 0; i < nStraight; i++) {
                Seg l = out.get(i);
                if (l.h != c.h || l.b - l.a < 8.0 * s.hc) continue;
                double gap = Math.max(l.a - c.b, c.a - l.b);
                if (gap > 6.0 * s.hc || Math.abs(posAt(l, mid) - c.pos) > SNAP_K * s.hc) continue;
                c.crooked = false;
                c.joined = true;
                c.slope = l.slope;
                (c.h ? s.hKeep : s.vKeep)[c.ids[0]] = true;
                out.add(c);
                break;
            }
        }
        // vệt tối sát mép ảnh (mép giấy / bóng mép máy quét) không phải đường kẻ
        double edge = 0.012 * L;
        for (int i = out.size() - 1; i >= 0; i--) {
            Seg sg = out.get(i);
            double lim = sg.h ? h : w;
            if (sg.pos < edge || sg.pos > lim - edge) out.remove(i);
        }
        dropStrokes(s, out);
        return out;
    }

    /**
     * Nét chữ viết tay / chữ số thẳng và mảnh (nét sổ của "l", "H", "1", nét gạch "—") trông như một đoạn kẻ ngắn. Đoạn ngắn
     * (< 4 cỡ chữ) là nét chữ chứ không phải đường kẻ khi: màu mực khác hẳn mọi đường kẻ dài (>= 8 cỡ chữ) ở gần nó (bảng
     * in đỏ, chữ viết bút xanh / đen; không có đường dài nào gần thì so với mọi đường dài của trang), hoặc (đoạn dọc) vắt
     * ngang qua một đường kẻ ngang dài (đường kẻ thật dừng ở chỗ giao). Bỏ đoạn đó và trả mực của nó về cho chữ (không còn
     * tính là đường kẻ khi đo chữ, cắt hình, nhận dạng lại).
     */
    static void dropStrokes(Scan s, ArrayList<Seg> segs) {
        double hc = s.hc;
        ArrayList<Seg> longs = new ArrayList<>();
        for (Seg sg : segs) if (sg.b - sg.a >= 8.0 * hc && sg.kr >= 0) longs.add(sg);
        if (longs.isEmpty()) return;
        ArrayList<Seg> near = new ArrayList<>();
        for (int i = segs.size() - 1; i >= 0; i--) {
            Seg sg = segs.get(i);
            if (sg.b - sg.a >= 4.0 * hc || sg.joined) continue;
            boolean stroke = false;
            if (sg.kr >= 0) {
                // các đường dài cách đoạn này không quá 3 cỡ chữ (khung ô bảng quanh nó)
                double mx = sg.h ? (sg.a + sg.b) / 2.0 : sg.pos, my = sg.h ? sg.pos : (sg.a + sg.b) / 2.0;
                near.clear();
                for (Seg l : longs) {
                    double along = l.h ? mx : my, across = l.h ? my : mx;
                    double d = Math.max(Math.max(l.a - along, along - l.b), Math.abs(across - posAt(l, along)));
                    if (d <= 3.0 * hc) near.add(l);
                }
                if (near.isEmpty()) near.addAll(longs);
                stroke = true;
                for (Seg l : near) {
                    if (Math.abs(l.kr - sg.kr) + Math.abs(l.kg - sg.kg) <= 0.12) {
                        stroke = false;
                        break;
                    }
                }
            }
            if (!stroke && !sg.h) {
                for (Seg l : longs) {
                    if (!l.h || sg.pos < l.a + hc || sg.pos > l.b - hc) continue;
                    double y = posAt(l, sg.pos), over = Math.max(2.0, 0.25 * hc) + l.t;
                    // đường dọc của bảng thấp (2 hàng cao < 2 cỡ chữ) cũng vắt qua đường ngang giữa nhưng hai đầu nằm đúng
                    // trên hai đường kẻ ngang dài khác (đỉnh / đáy bảng): vẫn là đường kẻ
                    if (sg.a < y - over && sg.b > y + over && !bridges(longs, l, sg, TOUCH_K * hc)) {
                        stroke = true;
                        break;
                    }
                }
            }
            if (stroke) {
                if (sg.ids != null) for (int id : sg.ids) (sg.h ? s.hKeep : s.vKeep)[id] = false;
                segs.remove(i);
            }
        }
    }

    /**
     * Đoạn dọc sg nối hai đường kẻ ngang dài (khác đường skip mà nó vắt qua): đầu trên chạm một đường, đầu dưới chạm một
     * đường khác (dung sai tol) — đường kẻ dọc của bảng, không phải nét chữ viết tay vắt qua đường kẻ.
     */
    static boolean bridges(ArrayList<Seg> longs, Seg skip, Seg sg, double tol) {
        boolean top = false, bottom = false;
        for (Seg l : longs) {
            if (l == skip || !l.h || sg.pos < l.a - tol || sg.pos > l.b + tol) continue;
            double y = posAt(l, sg.pos);
            if (Math.abs(y - sg.a) <= tol) top = true;
            if (Math.abs(y - sg.b) <= tol) bottom = true;
        }
        return top && bottom;
    }

    /** Chiều cao điển hình của khung từ (trung vị) * 0,6; def nếu không có từ. */
    static double wordHeight(ArrayList<W> ws, double def) {
        int n = ws.size();
        if (n == 0) return def;
        double[] hs = new double[n];
        for (int i = 0; i < n; i++) hs[i] = ws.get(i).oy1 - ws.get(i).oy0;
        java.util.Arrays.sort(hs);
        return Math.max(4.0, hs[n / 2] * 0.6);
    }

    /**
     * Kiểm một đường kẻ của ảnh phân tích ở độ phân giải đầy đủ: dọc theo đường, tại mỗi vị trí tìm nét mực mảnh cắt
     * ngang qua tâm dự đoán. Đường kẻ thật phủ kín gần hết chiều dài bằng nét mảnh (chỗ giao với đường vuông góc là nét
     * dày — vẫn tính là phủ); chuỗi chân chữ dính nhau thì đứt quãng. Trả về null nếu không đạt.
     */
    static Seg refine(Scan s, Flatten.Rules rs, int r, boolean horiz, int maxThick, int inkLevel) {
        int k = s.k, w = s.w, h = s.h;
        int a0 = rs.a0[r], a1 = rs.a1[r];
        float[] cen = rs.cen[r];
        int[] cov = rs.cov[r];
        int len = a1 - a0 + 1;
        int pStart = a0 * k, pEnd = Math.min(horiz ? w : h, (a1 + 1) * k);
        int lim = horiz ? h : w;
        int total = pEnd - pStart;
        if (total < 4) return null;
        double[] centers = new double[total];
        double[] at = new double[total];
        double[] thicks = new double[total];
        double denom = Math.max(40.0, 255.0 - inkLevel);
        int thin = 0, thick = 0, first = -1, last = -1;
        int lastCov = -1;
        long sumR = 0, sumG = 0, sumB = 0;
        for (int p = pStart; p < pEnd; p++) {
            int i = Math.min(len - 1, p / k - a0);
            // chỗ đường kẻ đứt trên ảnh phân tích: lấy tâm của vị trí có mực gần nhất phía trước
            if (cov[i] > 0) lastCov = i;
            int ci = lastCov >= 0 ? lastCov : i;
            if (cov[ci] == 0) continue;
            int c = (int) ((cen[ci] + 0.5f) * k);
            int lo = Math.max(0, c - k - 1), hi = Math.min(lim - 1, c + k + 1);
            int best = 256, bq = -1;
            for (int q = lo; q <= hi; q++) {
                int v = s.lq[horiz ? q * w + p : p * w + q] & 255;
                if (v < best) {
                    best = v;
                    bq = q;
                }
            }
            if (best >= RULE_Q) continue;
            int q0 = bq, q1 = bq;
            while (q0 > 0 && q1 - q0 <= maxThick && (s.lq[horiz ? (q0 - 1) * w + p : p * w + q0 - 1] & 255) < RULE_Q) q0--;
            while (q1 < lim - 1 && q1 - q0 <= maxThick && (s.lq[horiz ? (q1 + 1) * w + p : p * w + q1 + 1] & 255) < RULE_Q) q1++;
            if (first < 0) first = p;
            last = p;
            if (q1 - q0 + 1 > maxThick) {
                thick++;
            } else {
                centers[thin] = (q0 + q1 + 1) / 2.0;
                at[thin] = p;
                // độ dày dưới điểm ảnh: tổng độ tối cắt ngang nét (kể cả hai mép nhoè) chia cho độ tối của mực đặc
                int sum = 0;
                for (int q = Math.max(0, q0 - 1); q <= Math.min(lim - 1, q1 + 1); q++) sum += 255 - (s.lq[horiz ? q * w + p : p * w + q] & 255);
                thicks[thin] = sum / denom;
                // màu mực tại điểm tối nhất của nét
                int col = s.px[horiz ? bq * w + p : p * w + bq];
                sumR += (col >> 16) & 255;
                sumG += (col >> 8) & 255;
                sumB += col & 255;
                thin++;
            }
        }
        if (first < 0) return null;
        int span = last - first + 1;
        if ((thin + thick) * 100 < span * 80 || thin * 100 < span * 45 || thin < 4) return null;
        // vị trí = trung vị tâm nét sau khi trừ độ dốc (bình phương tối thiểu)
        double sx = 0, sy = 0, sxx = 0, sxy = 0;
        for (int i = 0; i < thin; i++) {
            sx += at[i];
            sy += centers[i];
            sxx += at[i] * at[i];
            sxy += at[i] * centers[i];
        }
        double den = thin * sxx - sx * sx;
        double slope = Math.abs(den) > 1e-9 ? (thin * sxy - sx * sy) / den : 0.0;
        if (Math.abs(slope) > 0.12) return null;
        double mid = (first + last + 1) / 2.0;
        double[] res = new double[thin];
        for (int i = 0; i < thin; i++) res[i] = centers[i] - slope * (at[i] - mid);
        double[] resAt = java.util.Arrays.copyOf(res, thin);
        java.util.Arrays.sort(res);
        // đường kẻ thật thì thẳng: 80% tâm nét nằm trong dải hẹp quanh đường khớp (cung tròn của con dấu, nét chữ ký
        // lượn thì lệch nhiều điểm ảnh)
        double spreadLim = Math.max(2.0, 0.6 * k + 1.0);
        double spread = res[Math.min(thin - 1, (int) (thin * 0.9))] - res[(int) (thin * 0.1)];
        double[] tk = java.util.Arrays.copyOf(thicks, thin);
        java.util.Arrays.sort(tk);
        Seg sg = new Seg();
        // không đủ thẳng: chỉ nhận nếu là khúc nối dài của một đường kẻ dài đã nhận (findSegs)
        sg.crooked = spread > spreadLim && !gentleCurve(at, resAt, thin, first, last, s.hc, spreadLim);
        sg.h = horiz;
        sg.pos = res[thin / 2];
        sg.a = first;
        sg.b = last + 1;
        sg.t = Math.max(0.6, tk[thin / 2]);
        sg.slope = slope;
        sg.longest = sg.b - sg.a;
        long tot = sumR + sumG + sumB;
        if (tot > 0) {
            sg.kr = (double) sumR / tot;
            sg.kg = (double) sumG / tot;
            sg.kl = tot / (3.0 * thin);
        }
        return sg;
    }

    /**
     * Đường kẻ dài trên giấy cong / gợn nhẹ (trang chưa phẳng hẳn, mép giấy quăn): tâm nét lệch khỏi đường thẳng khớp vài
     * điểm ảnh nhưng vẫn bám sát một đường cong TRƠN, thoải. Chia đường thành các khúc dài ~3 cỡ chữ, trung vị độ lệch (so
     * với đường thẳng khớp) của mỗi khúc là một nút; đường trơn nội suy tuyến tính giữa các nút. Đạt khi 80% tâm nét nằm
     * trong dải hẹp quanh đường trơn (dải như của đường thẳng), độ võng của đường trơn không quá 1,5% chiều dài và các nút
     * kề nhau không gãy khúc (cung con dấu, nét chữ ký lượn cong gắt hơn nhiều). at: vị trí dọc đường (tăng dần), r: độ lệch.
     */
    static boolean gentleCurve(double[] at, double[] r, int n, int first, int last, double hc, double lim) {
        double span = last - first + 1;
        double chunk = Math.max(24.0, 3.0 * hc);
        int m = (int) Math.floor(span / chunk);
        if (m < 3 || n < 8) return false;
        double step = span / m;
        double[] kx = new double[m], kv = new double[m];
        int nk = 0;
        double[] buf = new double[n];
        int i = 0;
        for (int c = 0; c < m; c++) {
            double lo = first + c * step, hi = first + (c + 1) * step;
            int cnt = 0;
            while (i < n && at[i] < hi) {
                if (at[i] >= lo) buf[cnt++] = r[i];
                i++;
            }
            if (cnt < Math.max(3.0, 0.3 * step)) continue;
            java.util.Arrays.sort(buf, 0, cnt);
            kx[nk] = (lo + hi) / 2.0;
            kv[nk] = buf[cnt / 2];
            nk++;
        }
        if (nk < 3 || nk * 10 < m * 7) return false;
        double vmin = kv[0], vmax = kv[0];
        for (int c = 1; c < nk; c++) {
            vmin = Math.min(vmin, kv[c]);
            vmax = Math.max(vmax, kv[c]);
        }
        if (vmax - vmin > Math.max(lim, 0.015 * span)) return false;
        // gãy khúc: độ lệch của một nút so với trung điểm hai nút kề
        for (int c = 1; c + 1 < nk; c++) {
            double t = (kx[c] - kx[c - 1]) / (kx[c + 1] - kx[c - 1]);
            double mid = kv[c - 1] + (kv[c + 1] - kv[c - 1]) * t;
            if (Math.abs(kv[c] - mid) > Math.max(lim, 0.04 * (kx[c + 1] - kx[c - 1]))) return false;
        }
        double[] d = new double[n];
        int seg = 0, inl = 0;
        for (int q = 0; q < n; q++) {
            double x = at[q];
            double sv;
            if (x <= kx[0]) {
                sv = kv[0];
            } else if (x >= kx[nk - 1]) {
                sv = kv[nk - 1];
            } else {
                while (seg + 1 < nk - 1 && x > kx[seg + 1]) seg++;
                double t = (x - kx[seg]) / (kx[seg + 1] - kx[seg]);
                sv = kv[seg] + (kv[seg + 1] - kv[seg]) * t;
            }
            d[q] = r[q] - sv;
            if (Math.abs(d[q]) <= lim) inl++;
        }
        java.util.Arrays.sort(d);
        double spread = d[Math.min(n - 1, (int) (n * 0.9))] - d[(int) (n * 0.1)];
        if (spread <= lim) return true;
        // đường dài (>= 8 cỡ chữ: chỉ có thể là đường kẻ) bị chữ viết tay vắt qua nhiều chỗ: nét chữ dính vào làm lệch tâm
        // nét ở các chỗ giao -> chỉ cần 80% tâm nét nằm trong dải +-lim quanh đường trơn
        return span >= 8.0 * hc && inl * 10 >= n * 8;
    }

    // ================================================================== đo từ

    static boolean isLower(int cp) {
        return Character.isLowerCase(cp);
    }

    /** Chữ thường chỉ cao bằng thân chữ (không có nét vươn lên / thả xuống), kể cả khi mang dấu tiếng Việt. */
    static boolean xOnly(int base) {
        return "aceimnorsuvwxzơư".indexOf(base) >= 0;
    }

    /** Chữ gốc của một chữ có dấu (theo bảng WordFont): 'ấ' -> 'a'; ký tự ngoài bảng trả về chính nó. */
    static int baseOf(int cp) {
        if (cp < 0x80) return cp;
        int k = WordFont.index(cp);
        if (k >= 0 && k < WordFont.N_ASCII) return k + 0x20;
        if (k >= WordFont.N_ASCII) {
            // các ký tự riêng: ơ ư Ơ Ư đ Đ đứng đầu bảng phụ
            int j = k - WordFont.N_ASCII;
            if (j == 0) return 'ơ';
            if (j == 1) return 'ư';
            if (j == 2) return 'O';
            if (j == 3) return 'U';
            if (j == 4) return 'd';
            if (j == 5) return 'D';
        }
        return cp;
    }

    /** Dấu nằm dưới đường chân chữ (dấu nặng) hoặc chữ có đuôi thả xuống. */
    static boolean hasBelow(String t) {
        int n = t.length();
        for (int i = 0; i < n; ) {
            int cp = t.codePointAt(i);
            i += Character.charCount(cp);
            if ("gjpqyQ,;()[]{}/|_ỵ".indexOf(cp) >= 0) return true;
            if (cp == 0x0323) return true;
            // chữ có dấu nặng dựng sẵn
            if ("ạặậẹệịọộợụựỵẠẶẬẸỆỊỌỘỢỤỰỴçÇ".indexOf(cp) >= 0) return true;
            int b = baseOf(cp);
            if (b == 'g' || b == 'j' || b == 'p' || b == 'q' || b == 'y') return true;
        }
        return false;
    }

    /** 1: mọi chữ cái là chữ thường chỉ cao bằng thân chữ; 2: toàn chữ hoa / chữ số; 0: khác (không đo cỡ theo chiều cao). */
    static int heightKind(String t) {
        int n = t.length();
        int letters = 0, xs = 0, caps = 0;
        for (int i = 0; i < n; ) {
            int cp = t.codePointAt(i);
            i += Character.charCount(cp);
            if (cp >= 0x300 && cp <= 0x36F) continue;
            if (Character.isDigit(cp)) {
                letters++;
                caps++;
                continue;
            }
            if (!Character.isLetter(cp)) {
                // dấu câu thấp (. , - :) không ảnh hưởng dải thân chữ; ký hiệu cao thì bỏ từ này
                if (".,-:–".indexOf(cp) >= 0) continue;
                return 0;
            }
            letters++;
            int b = baseOf(cp);
            if (Character.isUpperCase(cp)) caps++;
            else if (xOnly(b)) xs++;
        }
        if (letters < 2) return 0;
        if (xs == letters) return 1;
        if (caps == letters) return 2;
        return 0;
    }

    /**
     * Đo một từ trên ảnh gốc: khung mực (co / nới khung của bộ nhận dạng theo mực thật), dải thân chữ -> đường chân chữ
     * và cỡ chữ theo chiều cao, bề dày nét (dưới điểm ảnh: tổng độ tối của nét chia cho độ tối của mực đặc), màu mực.
     */
    static void measureWord(Scan s, W wd, int inkLevel) {
        int w = s.w, h = s.h;
        int bx0 = (int) Math.floor(wd.ox0), by0 = (int) Math.floor(wd.oy0);
        int bx1 = Math.min(w, (int) Math.ceil(wd.ox1)), by1 = Math.min(h, (int) Math.ceil(wd.oy1));
        wd.x0 = wd.ox0;
        wd.y0 = wd.oy0;
        wd.x1 = wd.ox1;
        wd.y1 = wd.oy1;
        wd.base = Double.NaN;
        wd.emH = 0;
        wd.stroke = 0;
        wd.sh0 = 0;
        wd.sh1 = 0;
        wd.sh2 = 0;
        wd.colored = false;
        wd.color = 0;
        wd.inkN = 0;
        wd.ulBot = 0;
        if (bx1 - bx0 < 1 || by1 - by0 < 2) return;
        int bh = by1 - by0;
        // từ chủ yếu là mực đen mà có lẫn mực màu (nét bút, con dấu vắt qua): chỉ đo trên mực đen
        int allN = 0, colorN = 0;
        for (int y = by0; y < by1; y++) {
            for (int x = bx0; x < bx1; x++) {
                int i = y * w + x;
                if ((s.lq[i] & 255) >= s.tq) continue;
                allN++;
                if ((s.cls[i] & 1) != 0) colorN++;
            }
        }
        boolean nc = colorN > 0 && (allN - colorN) * 10 >= allN * 4;
        int mx = Math.max(2, (int) Math.round(0.30 * bh)), my = Math.max(1, (int) Math.round(0.18 * bh));
        // cx: phạm vi dời mép trái / phải; cột mực lấy rộng hơn thế (để đo được bề rộng khe trắng bên ngoài mép ứng viên)
        int cx = Math.max(2, (int) Math.round(0.45 * bh));
        int rx0 = Math.max(0, bx0 - cx - mx), rx1 = Math.min(w, bx1 + cx + mx);
        int ry0 = Math.max(0, by0 - my), ry1 = Math.min(h, by1 + my);
        // mực theo cột (trong các hàng của khung nhận dạng)
        int[] col = new int[rx1 - rx0];
        for (int y = by0; y < by1; y++) {
            for (int x = rx0; x < rx1; x++) {
                if (s.boxInk(x, y, nc)) col[x - rx0]++;
            }
        }
        // Mép trái / phải của khung mực = chỗ bắt đầu / kết thúc một nét mực gần mép khung nhận dạng (trong phạm vi 0,45
        // chiều cao khung): khung của bộ nhận dạng có thể hụt mất một phần chữ đầu / cuối, lấn sang chữ của từ bên cạnh
        // hoặc lệch hẳn đi nửa chữ (ML Kit trên ảnh nhỏ), còn khe trắng giữa các chữ thì luôn có thật trên ảnh. Trong các
        // chỗ bắt đầu / kết thúc nét ở gần, ưu tiên chỗ có khe trắng RỘNG phía ngoài (khe giữa hai từ) hơn chỗ gần nhất
        // nhưng chỉ cách nét kế một khe hẹp (khe giữa hai chữ trong một từ): điểm = khoảng cách - 1,5 x bề rộng khe (khe
        // tính tối đa mx = 0,3 chiều cao khung).
        int tx0 = -1, tx1 = -1;
        double best0 = Double.MAX_VALUE, best1 = Double.MAX_VALUE;
        for (int x = Math.max(rx0, bx0 - cx); x <= bx0 + cx && x < rx1 && x < bx1; x++) {
            if (col[x - rx0] == 0) continue;
            if (x > 0 && (x == rx0 || col[x - 1 - rx0] != 0)) continue;
            int gap = 0;
            while (gap < mx && x - 1 - gap >= rx0 && col[x - 1 - gap - rx0] == 0) gap++;
            if (x - 1 - gap < 0) gap = mx;
            double cost = Math.abs(x - bx0) - 1.5 * gap;
            if (cost < best0) {
                best0 = cost;
                tx0 = x;
            }
        }
        for (int x = Math.min(rx1, bx1 + cx); x >= bx1 - cx && x > rx0 && x > bx0; x--) {
            if (col[x - 1 - rx0] == 0) continue;
            if (x < w && (x == rx1 || col[x - rx0] != 0)) continue;
            int gap = 0;
            while (gap < mx && x + gap < rx1 && col[x + gap - rx0] == 0) gap++;
            if (x + gap >= w) gap = mx;
            double cost = Math.abs(x - bx1) - 1.5 * gap;
            if (cost < best1) {
                best1 = cost;
                tx1 = x;
            }
        }
        if (tx0 < 0) {
            tx0 = bx0;
            while (tx0 < bx1 && col[tx0 - rx0] == 0) tx0++;
        }
        if (tx1 < 0) {
            tx1 = bx1;
            while (tx1 > tx0 && col[tx1 - 1 - rx0] == 0) tx1--;
        }
        if (tx1 <= tx0) return;
        // mực theo hàng (trong các cột của khung mực)
        int[] row = new int[ry1 - ry0];
        for (int y = ry0; y < ry1; y++) {
            int c = 0;
            for (int x = tx0; x < tx1; x++) {
                if (s.boxInk(x, y, nc)) c++;
            }
            row[y - ry0] = c;
        }
        int[] ul = underlineRows(s, wd, tx0, tx1, nc);
        if (ul != null) {
            // gạch chân ngắn (không dò ra thành đường kẻ): không tính vào khung chữ — cỡ chữ đo theo chiều cao khung
            wd.ulBot = ul[1] + 1;
            for (int y = Math.max(ry0, ul[0]); y <= ul[1] && y < ry1; y++) row[y - ry0] = Math.min(row[y - ry0], ul[2]);
        }
        int ty0 = by0, ty1 = by1;
        while (ty0 < ty1 && row[ty0 - ry0] == 0) ty0++;
        while (ty1 > ty0 && row[ty1 - 1 - ry0] == 0) ty1--;
        if (ty1 <= ty0) return;
        while (ty0 > ry0 && row[ty0 - 1 - ry0] > 0) ty0--;
        while (ty1 < ry1 && row[ty1 - ry0] > 0) ty1++;
        int[] ve = new int[2];
        int vc = WordFont.verticalUnits(wd.text, ve);
        if (vc > 0 && ve[1] > -100 && hasAlnum(wd.text)) {
            // chữ không có phần dưới chân mà cuối khung còn mực rời (dấu của chữ dòng dưới khi dòng sát nhau): không phải của từ
            // (khe trắng một hai hàng thì là chỗ nét mảnh bị đứt ở ảnh mờ: "2")
            int end = ty1 - 1, lo = ty0 + (int) (0.6 * (ty1 - ty0));
            while (end > lo && row[end - ry0] > 0) end--;
            int y = end;
            while (y > ty0 && row[y - ry0] == 0) y--;
            if (end > lo && end - y >= Math.max(3, (int) (0.1 * (ty1 - ty0) + 0.5))) ty1 = y + 1;
        }
        wd.x0 = tx0;
        wd.x1 = tx1;
        wd.y0 = ty0;
        wd.y1 = ty1;
        // màu mực
        long sr = 0, sg = 0, sb = 0;
        int inkN = 0, colN = 0;
        for (int y = ty0; y < ty1; y++) {
            for (int x = tx0; x < tx1; x++) {
                int i = y * w + x;
                if (!s.textInk(x, y, nc)) continue;
                inkN++;
                if ((s.cls[i] & 1) != 0) {
                    colN++;
                    int c = s.px[i];
                    sr += (c >> 16) & 255;
                    sg += (c >> 8) & 255;
                    sb += c & 255;
                }
            }
        }
        wd.inkN = inkN;
        if (inkN > 0 && colN * 10 >= inkN * 6) {
            wd.colored = true;
            // đậm hơn một chút so với trung bình (mép nét bị nhoè làm nhạt màu)
            int r = (int) (sr / colN * 0.85), g = (int) (sg / colN * 0.85), b = (int) (sb / colN * 0.85);
            wd.color = (r << 16) | (g << 8) | b;
        }
        // dải thân chữ: đoạn hàng liên tục dài nhất có lượng mực >= nửa TRUNG VỊ của các hàng có mực (cho hở một hàng).
        // Không so với hàng nhiều mực nhất: nét ngang của T, E, B, chữ số... làm vài hàng vọt lên, thân chữ thì không.
        int[] srt = new int[ty1 - ty0];
        int ns = 0;
        for (int y = ty0; y < ty1; y++) if (row[y - ry0] > 0) srt[ns++] = row[y - ry0];
        if (ns == 0) return;
        java.util.Arrays.sort(srt, 0, ns);
        int thr = Math.max(1, (int) Math.ceil(0.5 * srt[ns / 2]));
        int bestTop = -1, bestBot = -1, curTop = -1, gap = 0;
        for (int y = ty0; y <= ty1; y++) {
            boolean on = y < ty1 && row[y - ry0] >= thr;
            if (on) {
                if (curTop < 0) curTop = y;
                gap = 0;
            } else if (curTop >= 0) {
                gap++;
                if (gap > 1 || y >= ty1) {
                    int bot = y - gap;
                    if (bestTop < 0 || bot - curTop > bestBot - bestTop) {
                        bestTop = curTop;
                        bestBot = bot;
                    }
                    curTop = -1;
                    gap = 0;
                }
            }
        }
        if (bestTop < 0) return;
        int band = bestBot - bestTop + 1;
        int kind = heightKind(wd.text);
        // cỡ chữ + đường chân chữ theo nội dung: chiều cao khung mực chia cho phạm vi dọc của các ký tự đã nhận dạng
        if (vc > 0) ve[0] = frameTop(s, wd, ve[0], ve[1], tx0, tx1, ty0, ty1, nc);
        double expH = (ve[0] - ve[1]) / WordFont.UPM;
        double emT = vc > 0 && expH >= 0.4 ? (ty1 - ty0) / expH : 0.0;
        double emB = kind == 1 ? band / WordFont.X_HEIGHT : (kind == 2 ? band / WordFont.CAP_HEIGHT : 0.0);
        if (emT > 0) {
            wd.emH = emT;
            wd.base = ty1 + ve[1] / WordFont.UPM * emT;
        }
        if (emB > emT && frameFits(wd.text, kind, tx1 - tx0, emT, emB)) {
            // dải thân chữ nuốt cả dấu: bỏ phần dấu, không thì đo nhầm bề dày nét của dấu
            bestTop = Math.max(bestTop, bestBot + 1 - (int) (emT * (kind == 1 ? WordFont.X_HEIGHT : WordFont.CAP_HEIGHT) + 0.5));
            band = bestBot - bestTop + 1;
        } else if (emB > 0 && !(emT > 1.12 * emB && (brokenBand(s, wd, nc) || frameFits(wd.text, kind, tx1 - tx0, emT, emB)))) {
            // từ chỉ gồm chữ thường thấp / chữ hoa: dải thân chữ không phụ thuộc việc đọc đúng dấu
            wd.emH = emT > 0 && Math.abs(emT - emB) <= 0.12 * emB ? (emT + emB) / 2.0 : emB;
            wd.base = bestBot + 1;
        }
        // bề dày nét: các đoạn mực ngang trong dải thân chữ; đoạn dài (nét ngang, bụng chữ) không tính
        int maxRun = Math.max(3, (int) (0.45 * band));
        double denom = Math.max(40.0, 255.0 - inkLevel);
        int[] hist = new int[64];
        int cnt = 0;
        for (int y = bestTop; y <= bestBot; y++) {
            int x = tx0;
            while (x < tx1) {
                if (!s.textInk(x, y, nc)) {
                    x++;
                    continue;
                }
                int st = x;
                while (x < tx1 && s.textInk(x, y, nc)) x++;
                int rl = x - st;
                if (rl > maxRun) continue;
                // tổng độ tối của nét, kể cả hai mép nhoè
                int a = Math.max(0, st - 2), b = Math.min(w, x + 2);
                int sum = 0;
                for (int q = a; q < b; q++) sum += 255 - (s.lq[y * w + q] & 255);
                int v = (int) (sum * 4.0 / denom + 0.5);
                if (v > 63) v = 63;
                hist[v]++;
                cnt++;
            }
        }
        if (cnt >= 4) {
            int acc = 0;
            for (int v = 0; v < 64; v++) {
                acc += hist[v];
                if (acc * 2 >= cnt) {
                    wd.stroke = v / 4.0;
                    break;
                }
            }
        }
        // chữ nghiêng: nét sổ của chữ đứng xếp thẳng cột nên hình chiếu theo cột "sắc" (tổng bình phương lớn); chữ
        // nghiêng thì phải nắn nghiêng lại (dời hàng trên sang trái) mới sắc. Đo ở ba độ nghiêng 0 / 0,14 / 0,27, bỏ các
        // ký tự có nét chéo sẵn (leans).
        int tw = tx1 - tx0, thh = ty1 - ty0;
        if (tw >= 6 && thh >= 8) {
            boolean[] lean = leanColumns(wd, tx0, tx1);
            int pad = (int) (0.27 * thh) + 2;
            int[] c0 = new int[tw + pad], c1 = new int[tw + pad], c2 = new int[tw + pad];
            for (int y = ty0; y < ty1; y++) {
                int up = ty1 - 1 - y;
                int d1 = (int) (up * 0.14 + 0.5), d2 = (int) (up * 0.27 + 0.5);
                for (int x = tx0; x < tx1; x++) {
                    int q = x - tx0;
                    if ((lean != null && lean[q]) || !s.textInk(x, y, nc)) continue;
                    c0[q]++;
                    c1[q + pad - d1]++;
                    c2[q + pad - d2]++;
                }
            }
            double a0 = 0, a1 = 0, a2 = 0;
            for (int i = 0; i < tw + pad; i++) {
                a0 += (double) c0[i] * c0[i];
                a1 += (double) c1[i] * c1[i];
                a2 += (double) c2[i] * c2[i];
            }
            wd.sh0 = a0;
            wd.sh1 = a1;
            wd.sh2 = a2;
        }
    }

    /**
     * Ký tự có nét chéo sẵn: "7", "2", dấu phẩy in đứng trông như chữ nghiêng; A, V, W, Y... có hai nét chéo về hai phía nên
     * in đứng thì sắc lên khi nắn nghiêng, in nghiêng thì ngược lại. Không dùng để xét chữ nghiêng: số "7.272", chữ "VAY"
     * trong ô bảng từng thành chữ nghiêng.
     */
    static boolean leans(int cp) {
        return "27/\\,;AVWYZvwyz&".indexOf(baseOf(cp)) >= 0;
    }

    /** Các cột của [x0, x1) thuộc ký tự có nét chéo sẵn (theo vị trí tự nhiên của nó trong từ); null: từ không có ký tự nào. */
    static boolean[] leanColumns(W wd, int x0, int x1) {
        String t = wd.text;
        boolean any = false;
        for (int i = 0; i < t.length() && !any; i++) any = leans(t.charAt(i));
        double nat = natInkUnits(t);
        if (!any || !(nat > 0)) return null;
        boolean[] m = new boolean[x1 - x0];
        double k = (x1 - x0) / nat, pen = -WordFont.lsbUnits(t, WordFont.REGULAR);
        for (int i = 0; i < t.length(); ) {
            int cp = t.codePointAt(i), c = Character.charCount(cp);
            double adv = WordFont.advanceUnits(t.substring(i, i + c), WordFont.REGULAR);
            i += c;
            if (leans(cp)) {
                int b = (int) Math.min((double) (x1 - x0), Math.ceil((pen + adv) * k));
                for (int q = (int) Math.max(0.0, Math.floor(pen * k)); q < b; q++) m[q] = true;
            }
            pen += adv;
        }
        return m;
    }

    /**
     * Nét gạch chân của riêng một từ trong các cột [x0, x1): dải hàng mảnh ở nửa dưới từ, LIỀN một nét gần hết bề rộng (chân
     * các chữ thì đứt ở khe giữa hai chữ), hàng ngay phía trên trống ở mọi chữ không có đuôi. Đường kẻ ngắn dưới 2,5 cỡ chữ
     * không được dò như đường kẻ (findSegs) nên tính lẫn vào chữ: "Kính" gạch chân ra cỡ 16 thay vì 13. Trả về {hàng đầu,
     * hàng cuối, lượng mực của hàng trống phía trên}; null: không có.
     */
    static int[] underlineRows(Scan s, W wd, int x0, int x1, boolean nc) {
        String t = wd.text;
        int wid = x1 - x0;
        double hgt = wd.oy1 - wd.oy0;
        if (wd.glyphs < 2 || wid < 8 || hgt < 8 || hasFill(t)) return null;
        int thick = (int) Math.max(2.0, 0.12 * hgt), need = (int) Math.ceil(0.85 * wid);
        int lo = (int) (wd.oy0 + 0.55 * hgt), hi = (int) Math.min(s.h - 1, wd.oy1 + 0.3 * hgt);
        int end = -1;
        for (int y = hi; y >= lo - 2 && y >= 1; y--) {
            int run = 0, best = 0;
            for (int x = x0; x < x1; x++) {
                run = s.boxInk(x, y, nc) ? run + 1 : 0;
                best = Math.max(best, run);
            }
            if (best >= need) {
                if (end < 0) end = y;
                if (end - y + 1 > thick) return null;
                continue;
            }
            if (end < 0) continue;
            // hàng ngay trên nét: trống (cho phép một hàng nhoè)
            int c = gapInk(s, wd, x0, x1, y, nc, false);
            if (c >= 0) return y + 1 >= lo ? new int[]{y + 1, end, c} : null;
            c = gapInk(s, wd, x0, x1, y - 1, nc, false);
            return c >= 0 && y >= lo && end - y + 1 <= thick + 1 ? new int[]{y, end, c} : null;
        }
        return null;
    }

    /**
     * Hàng y có trống ở mọi chữ không có đuôi của từ không (g, y, p, q, j, dấu nặng, dấu phẩy thì được cắt qua): số điểm mực
     * của hàng; -1 nếu không trống hoặc từ không có chữ cái / chữ số nào không đuôi. rule: tính cả mực đang bị coi là đường
     * kẻ (nét chữ dính liền với "đường kẻ" cũng mang cờ đường kẻ).
     */
    static int gapInk(Scan s, W wd, int x0, int x1, int y, boolean nc, boolean rule) {
        String t = wd.text;
        double total = WordFont.advanceUnits(t, WordFont.REGULAR);
        if (!(total > 0)) return -1;
        int[] ve = new int[2];
        int all = 0, bad = 0, seen = 0;
        double pen = 0;
        for (int i = 0; i < t.length(); ) {
            int cp = t.codePointAt(i), n = Character.charCount(cp);
            String g = t.substring(i, i + n);
            i += n;
            double adv = WordFont.advanceUnits(g, WordFont.REGULAR);
            if (adv <= 0) continue;
            double a = x0 + (x1 - x0) * pen / total, b = x0 + (x1 - x0) * (pen + adv) / total;
            pen += adv;
            WordFont.verticalUnits(g, ve);
            if (!Character.isLetterOrDigit(cp) || ve[1] < -0.08 * WordFont.UPM) continue;
            // (bỏ 15% hai bên: bề rộng chữ của phông khác lệch đi một ít)
            for (int x = (int) Math.ceil(a + 0.15 * (b - a)); x < b - 0.15 * (b - a); x++) {
                seen++;
                if (s.boxInk(x, y, nc) || (rule && (s.lq[y * s.w + x] & 255) < s.tq)) bad++;
            }
        }
        if (seen == 0 || bad * 10 > seen) return -1;
        for (int x = x0; x < x1; x++) if (s.boxInk(x, y, nc)) all++;
        return all;
    }

    /**
     * Số ("29", "2022", "1.200") có dải thân chữ thấp hơn hẳn khung mực: dải đứt ở chỗ nét mảnh giữa chữ số, hay khung mực
     * lẫn vết khác / chữ số viết tay cao thấp không đều? Chữ số in cao bằng nhau: cụm cột mực nào (trừ dấu chấm, dấu phẩy)
     * cũng chạy suốt từ đỉnh tới chân khung -> khung đúng, dải bị đứt.
     */
    static boolean brokenBand(Scan s, W wd, boolean nc) {
        for (int i = 0; i < wd.text.length(); i++) {
            char c = wd.text.charAt(i);
            if (!Character.isDigit(c) && ".,-:".indexOf(c) < 0) return false;
        }
        int x0 = (int) wd.x0, x1 = (int) wd.x1, y0 = (int) wd.y0, y1 = (int) wd.y1;
        double h = y1 - y0, tol = Math.max(1.0, 0.06 * h);
        boolean any = false;
        for (int x = x0; x < x1; ) {
            int st = x, lo = y1, hi = y0 - 1;
            while (x < x1) {
                boolean ink = false;
                for (int y = y0; y < y1; y++) {
                    if (!s.boxInk(x, y, nc)) continue;
                    ink = true;
                    lo = Math.min(lo, y);
                    hi = Math.max(hi, y);
                }
                if (!ink) break;
                x++;
            }
            if (x == st) {
                x++;
                continue;
            }
            if (hi - lo + 1 < 0.4 * h) continue;
            if (lo - y0 > tol || y1 - 1 - hi > tol) return false;
            any = true;
        }
        return any;
    }

    /**
     * Cỡ đo theo khung mực (emT) và theo dải thân chữ (emB) chênh hẳn nhau: tin khung mực (true) hay dải thân chữ? Dải thấp
     * hơn: dải đứt giữa chữ (hàng giữa của "CCCD", "các" còn ít mực) hoặc khung lẫn vết khác. Dải cao hơn: dải nuốt cả dấu
     * ("LỄ", "sĩ") hoặc dấu đọc sai (dấu nằm ngoài khung: frameTop). Cỡ suy từ bề rộng của từ phân xử. (Số: xem brokenBand
     * — chữ số của phông khác rộng hơn hẳn Times New Roman.)
     */
    static boolean frameFits(String t, int kind, int inkW, double emT, double emB) {
        double nat = natInkUnits(t) / WordFont.UPM;
        if (!(emT > 0) || !(nat > 0)) return false;
        boolean letter = false;
        for (int i = 0; i < t.length() && !letter; i += Character.charCount(t.codePointAt(i))) letter = Character.isLetter(t.codePointAt(i));
        if (!letter) return false;
        double emW = inkW / nat, far = kind == 1 ? 1.28 : 1.2;
        if (emB > emT) return emB > far * emT && emW < 0.87 * emB;
        return emT > far * emB && emW * emW > emT * emB;
    }

    /**
     * Đỉnh (1/2048 cỡ chữ, tính từ đường chân chữ) của phần chữ nằm TRONG khung mực: khung của bộ nhận dạng hay cắt ngang dưới
     * dấu của chữ hoa ("XÃ", "TÌM", "Áo") — khi đó là đỉnh chữ không dấu, không phải đỉnh dấu (top). Chữ không dấu cao hết cỡ
     * (X; T, M) có mực sát đỉnh khung thì đỉnh khung là đỉnh chữ; không có chữ như thế: phía trên khung là khe trắng rồi lại
     * có mực (cách dưới 0,16 cỡ chữ — có khi là đuôi chữ của dòng trên), mà trong khung không có khe trắng giữa dấu với chữ.
     */
    static int frameTop(Scan s, W wd, int top, int bot, int x0, int x1, int y0, int y1, boolean nc) {
        String t = wd.text;
        int n = t.length(), low = -100000;
        boolean caps = false;
        int[] ve = new int[2];
        for (int i = 0; i < n; i += Character.charCount(t.codePointAt(i))) {
            int cp = t.codePointAt(i), b = bareTop(cp, ve);
            low = Math.max(low, b);
            caps |= Character.isUpperCase(cp) && WordFont.verticalUnits(t.substring(i, i + Character.charCount(cp)), ve) > 0 && ve[0] >= b + 200;
        }
        double nat = natInkUnits(t);
        if (!caps || top - low < 200 || low <= bot || !(nat > 0)) return top;
        double em = (y1 - y0) * WordFont.UPM / (low - bot), k = (x1 - x0) / nat, pen = -WordFont.lsbUnits(t, WordFont.REGULAR);
        int deep = Math.max(1, (int) (0.4 * (top - low) / WordFont.UPM * em + 0.5)), plain = 0, hit = 0;
        boolean apart = false;
        int ink = 0, far = Math.max(0, y0 - Math.max(3, (int) (0.16 * em + 0.5)));
        for (int i = 0; i < n; ) {
            int cp = t.codePointAt(i), c = Character.charCount(cp);
            String g = t.substring(i, i + c);
            double adv = WordFont.advanceUnits(g, WordFont.REGULAR), left = pen;
            i += c;
            pen += adv;
            if (WordFont.verticalUnits(g, ve) == 0 || ve[0] < low - 100) continue;
            boolean marked = ve[0] > low + 100;
            int a = x0 + (int) Math.max(0.0, (left + (marked ? 0.05 : 0.15) * adv) * k);
            int b = x0 + (int) Math.min((double) (x1 - x0), Math.ceil((left + (marked ? 0.7 : 0.85) * adv) * k));
            if (marked) {
                // chữ có dấu: từ đỉnh khung xuống có khe trắng giữa dấu và chữ không (bỏ phần bên phải: móc của Ơ, Ư lấp khe)
                int y = y0, end = y0 + (y1 - y0) / 2;
                while (y < end && countInk(s, a, b, y, y + 1, nc) == 0) y++;
                while (y < end && countInk(s, a, b, y, y + 1, nc) > 0) y++;
                apart |= y < end;
                ink += countInk(s, a, b, far, y0, nc);
                continue;
            }
            plain++;
            if (countInk(s, a, b, y0, Math.min(y1, y0 + deep), nc) > 0) hit++;
        }
        boolean out = plain > 0 ? hit * 2 > plain : !apart && ink >= 2 && countInk(s, x0, x1, y0 - 1, y0, nc) == 0;
        return out ? low : top;
    }

    static boolean hasAlnum(String t) {
        for (int i = 0; i < t.length(); i += Character.charCount(t.codePointAt(i))) if (Character.isLetterOrDigit(t.codePointAt(i))) return true;
        return false;
    }

    /** Đỉnh của ký tự khi bỏ dấu (1/2048 cỡ chữ); không có trong bảng số đo: -100000. ve: chỗ để tạm. */
    static int bareTop(int cp, int[] ve) {
        int b = baseOf(cp);
        String g = b == cp ? new String(Character.toChars(cp)) : String.valueOf((char) b);
        return WordFont.verticalUnits(g, ve) > 0 ? ve[0] : -100000;
    }

    /** Số điểm mực của chữ trong [x0, x1) x [y0, y1). */
    static int countInk(Scan s, int x0, int x1, int y0, int y1, boolean nc) {
        int n = 0;
        for (int y = y0; y < y1; y++) {
            for (int x = x0; x < x1; x++) if (s.boxInk(x, y, nc)) n++;
        }
        return n;
    }

    static boolean ruleLike(String t) {
        int n = t.length();
        if (n == 0) return false;
        for (int i = 0; i < n; ) {
            int cp = t.codePointAt(i);
            i += Character.charCount(cp);
            if ("|lI1!_-—–[]()/\\.,':;¦=~Li".indexOf(cp) < 0) return false;
        }
        return true;
    }

    /** Chuỗi chỉ gồm ký hiệu kẻ vạch (không chữ, không số): "—¬", "|_", "═"... */
    static boolean onlyStrokes(String t) {
        int n = t.length();
        if (n == 0) return false;
        for (int i = 0; i < n; ) {
            int cp = t.codePointAt(i);
            i += Character.charCount(cp);
            if ("|_-—–¦=~¬¯‾".indexOf(cp) < 0 && !(cp >= 0x2500 && cp <= 0x257F)) return false;
        }
        return true;
    }

    /** Ký tự mà bộ nhận dạng hay đọc ra từ một đường kẻ dọc / ngang. */
    static boolean vRuleChar(int cp) {
        return "|lI1!![]()/\\¦'\"‘’“”`´ijtf:;.,".indexOf(cp) >= 0;
    }

    static boolean hRuleChar(int cp) {
        return "_-—–=~.,".indexOf(cp) >= 0;
    }

    /** Bề rộng mực tự nhiên (1/2048 em, kiểu thường) của chuỗi t. */
    static int natInkUnits(String t) {
        return WordFont.advanceUnits(t, WordFont.REGULAR) - WordFont.lsbUnits(t, WordFont.REGULAR) - WordFont.rsbUnits(t, WordFont.REGULAR);
    }

    /**
     * Độ lệch (theo em) giữa bề rộng mực đo được và bề rộng tự nhiên của chuỗi t, với em suy từ chiều cao khung mực và
     * phạm vi dọc của chính chuỗi đó (mỗi giả thuyết về nội dung tự suy ra cỡ chữ của nó).
     */
    static double widthMisfit(String t, double inkW, double inkH, double wf) {
        int[] ve = new int[2];
        int vc = WordFont.verticalUnits(t, ve);
        double expH = (ve[0] - ve[1]) / WordFont.UPM;
        double em = vc > 0 && expH >= 0.25 ? inkH / expH : inkH / 0.9;
        if (!(em > 0)) return 99.0;
        return Math.abs(inkW / em - natInkUnits(t) / WordFont.UPM * wf);
    }

    /**
     * Phông của trang rộng / hẹp hơn Times New Roman bao nhiêu lần: trung vị (theo số ký tự) của tỷ số giữa bề rộng mực
     * đo được và bề rộng tự nhiên, với em suy từ chiều cao khung mực. 1 nếu trang quá ít chữ.
     */
    static double widthFactor(ArrayList<W> ws) {
        ArrayList<double[]> items = new ArrayList<>();
        int[] ve = new int[2];
        for (W wd : ws) {
            // (chữ viết tay của lượt nhận dạng lại: rộng hẹp tuỳ tay, không tính)
            if (wd.drop || wd.glyphs < 3 || wd.inkN <= 0 || wd.pass > 0) continue;
            int vc = WordFont.verticalUnits(wd.text, ve);
            double expH = (ve[0] - ve[1]) / WordFont.UPM;
            int nat = natInkUnits(wd.text);
            if (vc == 0 || expH < 0.4 || nat <= 0) continue;
            double em = (wd.y1 - wd.y0) / expH;
            if (!(em > 0)) continue;
            items.add(new double[]{((wd.x1 - wd.x0) / em) / (nat / WordFont.UPM), wd.glyphs});
        }
        return items.size() >= 8 ? clampD(wmedian(items), 0.75, 1.4) : 1.0;
    }

    /** Cỡ chữ điển hình của trang (em, điểm ảnh): trung vị theo số ký tự của em suy từ chiều cao khung mực; 0 nếu ít chữ. */
    static double typicalEm(ArrayList<W> ws) {
        ArrayList<double[]> items = new ArrayList<>();
        int[] ve = new int[2];
        for (W wd : ws) {
            // (chữ viết tay của lượt nhận dạng lại: to nhỏ tuỳ tay, không tính)
            if (wd.drop || wd.glyphs < 3 || wd.inkN <= 0 || wd.pass > 0) continue;
            int vc = WordFont.verticalUnits(wd.text, ve);
            double expH = (ve[0] - ve[1]) / WordFont.UPM;
            if (vc == 0 || expH < 0.4) continue;
            double em = (wd.y1 - wd.y0) / expH;
            if (em > 0) items.add(new double[]{em, wd.glyphs});
        }
        return items.size() >= 8 ? wmedian(items) : 0.0;
    }

    /** Loại ký tự của dòng điền: 1 dấu chấm, 2 gạch dưới, 3 gạch ngang; 0: không phải. */
    static int fillKind(int cp) {
        if (cp == '.' || cp == 0x2026 || cp == 0xB7) return 1;
        if (cp == '_') return 2;
        if (cp == '-' || cp == 0x2013 || cp == 0x2014) return 3;
        return 0;
    }

    /** Chỗ kết thúc của đoạn dòng điền dài nhất bắt đầu tại i (>= 3 chấm / gạch dưới, >= 4 gạch ngang); -1: không có. */
    static int fillEnd(String t, int i) {
        int n = t.length(), j = i, units = 0, kind = fillKind(t.charAt(i));
        if (kind == 0) return -1;
        while (j < n && fillKind(t.charAt(j)) == kind) {
            units += t.charAt(j) == 0x2026 ? 3 : 1;
            j++;
        }
        return units >= (kind == 3 ? 4 : 3) ? j : -1;
    }

    /** Chuỗi có dòng điền ("......", "Họ tên:____", "....../QĐ") không. */
    static boolean hasFill(String t) {
        for (int i = 0; i < t.length(); i++) if (fillEnd(t, i) > 0) return true;
        return false;
    }

    /**
     * Dòng điền do chính bộ nhận dạng đọc ra ("......", "______", "Họ tên:......", "....../QĐ"). Số ký tự đọc được không tin
     * được (40 dấu chấm thành 10) mà cỡ chữ lại suy từ bề rộng của nội dung: lệch nhiều thì tính lại số ký tự theo bề rộng
     * mực. Từ chỉ gồm dòng điền (hoặc phần điền chiếm quá nửa) không dùng để đo cỡ / kiểu chữ (leader), khung cao như chữ
     * thường để nối dòng với nhãn đứng trước — như "từ" dòng chấm của findLeaders. Trả về true nếu từ có dòng điền.
     */
    static boolean fitFill(Scan s, W wd, double em0, double wf) {
        String t = wd.text;
        if (!hasFill(t)) return false;
        int n = t.length();
        int[] ve = new int[2];
        int vc = WordFont.verticalUnits(t, ve);
        double expH = (ve[0] - ve[1]) / WordFont.UPM;
        double em = em0 > 0 ? em0 : 1.4 * s.hc;
        StringBuilder rest = new StringBuilder();
        double fillU = 0;
        for (int i = 0; i < n; ) {
            int j = fillEnd(t, i);
            if (j > 0) {
                fillU += WordFont.advanceUnits(t.substring(i, j), WordFont.REGULAR);
                i = j;
            } else {
                rest.append(t.charAt(i++));
            }
        }
        boolean pure = rest.length() == 0;
        if (!pure && vc > 0 && expH >= 0.4) {
            // có nhãn: cỡ chữ theo chiều cao của chính nó
            double e = (wd.y1 - wd.y0) / expH;
            if (e > 0.6 * em && e < 1.7 * em) em = e;
        }
        double restU = WordFont.advanceUnits(rest.toString(), WordFont.REGULAR) * wf;
        double want = (wd.x1 - wd.x0) / em * WordFont.UPM + WordFont.lsbUnits(t, WordFont.REGULAR) + WordFont.rsbUnits(t, WordFont.REGULAR) - restU;
        boolean redo = want > 0 && Math.abs(want - fillU) > Math.max(0.2 * fillU, 600.0);
        if (redo) {
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < n; ) {
                int j = fillEnd(t, i);
                if (j < 0) {
                    sb.append(t.charAt(i++));
                    continue;
                }
                int kind = fillKind(t.charAt(i));
                char c = kind == 1 ? '.' : (kind == 2 ? '_' : '-');
                double share = want * WordFont.advanceUnits(t.substring(i, j), WordFont.REGULAR) / fillU;
                int count = (int) clampD(rnd(share / WordFont.advanceUnits(String.valueOf(c), WordFont.REGULAR)), 2, 400);
                for (int q = 0; q < count; q++) sb.append(c);
                i = j;
            }
            wd.text = sb.toString();
            wd.glyphs = Math.max(1, WordFont.glyphCount(wd.text));
        }
        wd.leader = pure || redo || fillU > restU;
        if (pure) {
            wd.base = wd.y1 + ve[1] / WordFont.UPM * em;
            wd.y0 = Math.min(wd.y0, wd.base - 0.75 * em);
            wd.y1 = Math.max(wd.y1, wd.base);
            wd.emH = 0;
        }
        return true;
    }

    /** Chuỗi chỉ gồm dòng điền ("......", "______"). */
    static boolean onlyFill(String t) {
        int i = 0;
        while (i < t.length()) {
            int j = fillEnd(t, i);
            if (j < 0) return false;
            i = j;
        }
        return i > 0;
    }

    /**
     * Khung của dòng điền chỉ gồm chấm / gạch hay lấn sang từ đứng sát nó ("20....", "ngày.....": khung của "...." bắt đầu từ
     * giữa số 0, từ giữa chữ y; khung của "20" dừng ở đó). Cụm cột có mực cao quá lim là chữ: bỏ khỏi khung dòng điền, trả cho
     * từ cùng dòng đứng sát phía đó rồi đo lại từ ấy. Không còn chấm nào thì bỏ dòng điền.
     */
    static void shareFill(Scan s, ArrayList<W> ws, W wd, double lim, int inkLevel) {
        int x0 = (int) wd.x0, x1 = (int) wd.x1, y0 = (int) wd.y0, y1 = (int) wd.y1;
        int a = -1, b = -1, top = y1, bot = y0;
        int left = -1, right = -1;   // mép phải của cụm chữ cuối trước chấm đầu / mép trái của cụm chữ đầu sau chấm cuối
        for (int x = x0; x < x1; ) {
            // một cụm cột có mực liền nhau
            int st = x, lo = y1, hi = y0 - 1;
            while (x < x1) {
                boolean ink = false;
                for (int y = y0; y < y1; y++) {
                    if (!s.boxInk(x, y, false)) continue;
                    ink = true;
                    lo = Math.min(lo, y);
                    hi = Math.max(hi, y);
                }
                if (!ink) break;
                x++;
            }
            if (x == st) {
                x++;
                continue;
            }
            if (hi - lo + 1 > lim) {
                if (a < 0) left = x;
                else if (right < 0) right = st;
                continue;
            }
            if (a < 0) a = st;
            b = x;
            right = -1;
            top = Math.min(top, lo);
            bot = Math.max(bot, hi + 1);
        }
        if (a < 0) {
            wd.drop = true;
            return;
        }
        W prev = null, next = null;
        for (W o : ws) {
            if (o == wd || o.drop || o.line != wd.line || o.pass != wd.pass || onlyFill(o.text)) continue;
            if (Math.min(o.y1, y1) - Math.max(o.y0, y0) < 0.5 * Math.min(o.y1 - o.y0, y1 - y0)) continue;
            double c = (o.x0 + o.x1) / 2.0;
            if (c < a && (prev == null || o.x1 > prev.x1)) prev = o;
            if (c > b && (next == null || o.x0 < next.x0)) next = o;
        }
        wd.x0 = a;
        wd.x1 = b;
        wd.y0 = top;
        wd.y1 = bot;
        if (left > 0 && prev != null && prev.ox1 < left && prev.x1 > x0 - lim) {
            prev.ox1 = left;
            measureWord(s, prev, inkLevel);
        }
        if (right > 0 && next != null && next.ox0 > right && next.x0 < x1 + lim) {
            next.ox0 = right;
            measureWord(s, next, inkLevel);
        }
    }

    /**
     * Đường kẻ ngang trong khung một từ là GẠCH CHÂN của từ đó chứ không phải nét chữ: dài gần hết từ, nằm dưới đường chân
     * chữ, hàng ngay phía trên trống ở mọi chữ không có đuôi (gapInk). Nét chữ (chân các chữ số "2022", chân có gờ) thì dính
     * liền với chữ.
     */
    static boolean isUnderline(Scan s, W wd, Seg sg) {
        if (!sg.h || Double.isNaN(wd.base) || wd.inkN <= 0 || hasFill(wd.text)) return false;
        double top = sg.pos - 0.5 * sg.t;
        if (top - wd.base < Math.max(1.0, 0.03 * (wd.y1 - wd.y0))) return false;
        if (Math.min(sg.b, wd.x1) - Math.max(sg.a, wd.x0) < 0.8 * (wd.x1 - wd.x0)) return false;
        int x0 = (int) wd.x0, x1 = (int) wd.x1, y = (int) Math.floor(top) - 1;
        return y >= 1 && (gapInk(s, wd, x0, x1, y, false, true) >= 0 || gapInk(s, wd, x0, x1, y - 1, false, true) >= 0);
    }

    /**
     * Khung mực cao gấp đôi chữ mà bề rộng vẫn đúng là chữ cỡ thường của trang: khung của bộ nhận dạng chờm sang dòng bên
     * cạnh (dòng sát nhau, ảnh nhỏ / mờ) nên lấy cả dấu của dòng dưới hoặc chân chữ của dòng trên. Tìm các hàng của chính
     * từ đó — phần mực tách khỏi phần còn lại bằng hàng trắng và cao đúng với cỡ chữ suy từ bề rộng — rồi thu khung (oy0,
     * oy1) về đó; trả về false (khung giữ nguyên) khi không tìm được. Còn một phần khác cũng cao gần bằng thế thì là nhiều
     * dòng chữ bị đọc gộp thành một từ (cột số của bảng thành "mm"): nội dung đọc được không của dòng nào cả.
     * natW: bề rộng mực tự nhiên của từ (em, đã nhân hệ số phông của trang); expH: chiều cao mực của từ (em).
     */
    static boolean ownRows(Scan s, W wd, double natW, double expH, double em0) {
        int x0 = (int) wd.x0, x1 = (int) wd.x1, y0 = (int) wd.y0, y1 = (int) wd.y1;
        if (!(em0 > 0) || !(natW > 0) || x1 <= x0 || y1 - y0 < 4) return false;
        double em = (x1 - x0) / natW;
        if (em < 0.7 * em0 || em > 1.4 * em0) return false;
        int[] a = new int[y1 - y0], b = new int[y1 - y0];
        int n = 0;
        boolean on = false;
        for (int y = y0; y < y1; y++) {
            boolean ink = false;
            for (int x = x0; x < x1 && !ink; x++) ink = s.boxInk(x, y, false);
            if (ink && !on) a[n++] = y;
            if (ink) b[n - 1] = y + 1;
            on = ink;
        }
        // (nét nhoè ở ảnh nhỏ làm chữ cao thêm chừng 2 điểm ảnh)
        double want = expH * em, best = 0.35 * want + 2.0;
        int top = -1, bot = -1;
        for (int i = 0; i < n; i++) {
            for (int j = i; j < n; j++) {
                double d = Math.abs(b[j] - a[i] - want);
                if (d < best) {
                    best = d;
                    top = i;
                    bot = j;
                }
            }
        }
        if (top < 0 || (top == 0 && bot == n - 1)) return false;
        int hgt = b[bot] - a[top];
        for (int i = 0; i < n; i++) {
            if ((i < top || i > bot) && (b[i] - a[i]) > 0.75 * hgt) return false;
        }
        wd.oy0 = a[top];
        wd.oy1 = b[bot];
        return true;
    }

    /** Có đường kẻ đã nhận chạy qua một đầu của khung từ không. side: 0 trái, 1 phải (đường dọc), 2 đáy (đường ngang). */
    static Seg ruleAtEnd(ArrayList<Seg> segs, W wd, int side) {
        double hgt = wd.oy1 - wd.oy0, wid = wd.ox1 - wd.ox0;
        for (Seg sg : segs) {
            if (sg.drop) continue;
            if (side == 2) {
                if (!sg.h) continue;
                if (Math.min(sg.b, wd.ox1) - Math.max(sg.a, wd.ox0) < 0.5 * wid) continue;
                if (sg.pos >= wd.oy1 - 0.35 * hgt && sg.pos <= wd.oy1 + 0.6 * hgt) return sg;
            } else {
                if (sg.h) continue;
                if (Math.min(sg.b, wd.oy1) - Math.max(sg.a, wd.oy0) < 0.5 * hgt) continue;
                // đường kẻ nằm trong đầu khung hoặc ngay sát ngoài (bộ nhận dạng đặt khung lệch khỏi đường kẻ)
                if (side == 0 && sg.pos >= wd.ox0 - 0.6 * hgt && sg.pos <= wd.ox0 + 0.4 * hgt) return sg;
                if (side == 1 && sg.pos >= wd.ox1 - 0.4 * hgt && sg.pos <= wd.ox1 + 0.6 * hgt) return sg;
            }
        }
        return null;
    }

    /** Số thành phần liên thông (>= 3 điểm) của mực trong khung mực của từ (toạ độ ảnh gốc). */
    static int inkComponents(Scan s, int x0, int y0, int x1, int y1) {
        int bw = x1 - x0, bh = y1 - y0;
        if (bw <= 0 || bh <= 0 || (long) bw * bh > 4000000L) return 0;
        byte[] seen = new byte[bw * bh];
        int[] stack = new int[bw * bh];
        int comps = 0;
        for (int start = 0; start < bw * bh; start++) {
            if (seen[start] != 0) continue;
            int sx = start % bw, sy = start / bw;
            if (!s.ink(x0 + sx, y0 + sy)) continue;
            int top = 0, size = 0;
            stack[top++] = start;
            seen[start] = 1;
            while (top > 0) {
                int i = stack[--top];
                size++;
                int x = i % bw, y = i / bw;
                for (int dy = -1; dy <= 1; dy++) {
                    int yy = y + dy;
                    if (yy < 0 || yy >= bh) continue;
                    for (int dx = -1; dx <= 1; dx++) {
                        int xx = x + dx;
                        if (xx < 0 || xx >= bw) continue;
                        int j = yy * bw + xx;
                        if (seen[j] == 0 && s.ink(x0 + xx, y0 + yy)) {
                            seen[j] = 1;
                            stack[top++] = j;
                        }
                    }
                }
            }
            if (size >= 3) comps++;
        }
        return comps;
    }

    /**
     * Lọc "rác" do bộ nhận dạng đọc nhầm:
     * - đường kẻ nằm gọn trong khung một từ nhiều chữ là nét chữ (chân chữ dính nhau, gạch dưới "____") -> bỏ đường kẻ;
     * - từ một ký tự kiểu "|", "l", "_" trùng với đường kẻ, từ không có điểm mực nào ngoài đường kẻ -> bỏ từ;
     * - ký tự đầu / cuối từ do đường kẻ sát bên bị đọc thành chữ ("|Máy", "2_") -> gọt đi khi bề rộng mực khớp hơn;
     * - nét mực màu liền một mạch bị đọc thành vài chữ (chữ ký, nét bút) -> bỏ từ, để phần mực thành hình.
     */
    static void dropRuleJunk(Scan s, ArrayList<W> ws, ArrayList<Seg> segs, int inkLevel) {
        for (Seg sg : segs) {
            double len = sg.b - sg.a;
            for (W wd : ws) {
                if (wd.drop) continue;
                double x0 = wd.ox0 - 2, y0 = wd.oy0 - 2, x1 = wd.ox1 + 2, y1 = wd.oy1 + 2;
                double lo, hi, across0, across1;
                if (sg.h) {
                    lo = x0;
                    hi = x1;
                    across0 = y0;
                    across1 = y1;
                } else {
                    lo = y0;
                    hi = y1;
                    across0 = x0;
                    across1 = x1;
                }
                if (sg.pos < across0 || sg.pos > across1) continue;
                double ol = Math.min(sg.b, hi) - Math.max(sg.a, lo);
                if (ol <= 0) continue;
                double thinLim = Math.max(3.0 * sg.t, 0.6 * s.hc);
                boolean thinWord = (across1 - across0 - 4) <= thinLim;
                if (ol >= 0.8 * len) {
                    // đường kẻ nằm trong khung từ
                    if (isUnderline(s, wd, sg)) continue;
                    if (wd.glyphs >= 2 || !thinWord || !ruleLike(wd.text)) {
                        sg.drop = true;
                    } else {
                        wd.drop = true;
                    }
                } else if (ruleLike(wd.text) && thinWord && ol >= 0.6 * (hi - lo - 4)) {
                    // từ mảnh nằm dọc theo một đường kẻ dài hơn nó
                    wd.drop = true;
                } else if (onlyStrokes(wd.text) && ol >= 0.6 * (hi - lo - 4) && sg.pos >= across0 + 2 && sg.pos <= across1 - 2) {
                    // "từ" chỉ gồm ký hiệu kẻ vạch mà có đường kẻ dài chạy xuyên qua khung: đọc ra từ chỗ các đường kẻ giao nhau.
                    // Chỉ tính đường kẻ đi qua phần TRONG khung (không tính phần nới 2 điểm ảnh): ở ảnh nhỏ, đường gạch chân
                    // dưới tiêu ngữ chỉ cách chân chữ 2-3 điểm ảnh, không được làm mất dấu "-" thật trong dòng chữ phía trên.
                    wd.drop = true;
                }
            }
        }
        // nét chữ nhận nhầm là đường kẻ: trả mực của nó về cho chữ rồi đo lại các từ nó đi qua (không thì chân các chữ số
        // "2022" bị trừ khỏi chữ -> khung thấp đi, cỡ chữ nhỏ hẳn; "______" thành từ không có mực -> bị bỏ)
        ArrayList<Seg> strokes = new ArrayList<>();
        for (int i = segs.size() - 1; i >= 0; i--) {
            Seg sg = segs.get(i);
            if (!sg.drop) continue;
            if (sg.ids != null) for (int id : sg.ids) (sg.h ? s.hKeep : s.vKeep)[id] = false;
            strokes.add(sg);
            segs.remove(i);
        }
        if (!strokes.isEmpty()) {
            for (W wd : ws) {
                if (wd.drop) continue;
                double pad = 0.5 * (wd.oy1 - wd.oy0);
                for (Seg sg : strokes) {
                    double a0 = sg.h ? sg.a : sg.pos, a1 = sg.h ? sg.b : sg.pos, b0 = sg.h ? sg.pos : sg.a, b1 = sg.h ? sg.pos : sg.b;
                    if (a1 < wd.ox0 - pad || a0 > wd.ox1 + pad || b1 < wd.oy0 - pad || b0 > wd.oy1 + pad) continue;
                    measureWord(s, wd, inkLevel);
                    break;
                }
            }
        }
        double wf = widthFactor(ws), em0 = typicalEm(ws);
        for (W wd : ws) if (!wd.drop && wd.inkN > 0 && onlyFill(wd.text)) shareFill(s, ws, wd, 0.35 * (em0 > 0 ? em0 : 1.4 * s.hc), inkLevel);
        for (W wd : ws) {
            if (wd.drop) continue;
            // không có điểm mực nào (ngoài đường kẻ) trong khung: bộ nhận dạng "đọc" ra từ đường kẻ / nền giấy
            if (wd.inkN == 0) {
                wd.drop = true;
                continue;
            }
            // gọt ký tự rác ở hai đầu: ký tự kiểu đường kẻ ("|", "_"...) mà bỏ đi thì phần chữ còn lại khớp bề rộng mực
            // hơn hẳn; có đường kẻ chạy sát đầu đó thì xét cả các ký tự mảnh khác (', l, 1...) và chỉ cần khớp hơn một chút
            boolean changed = false;
            boolean fill = fitFill(s, wd, em0, wf);
            for (int pass = 0; pass < 3 && wd.glyphs >= 2 && !wd.keepEnds && !fill; pass++) {
                String t = wd.text;
                double ink = wd.x1 - wd.x0, hgt = wd.y1 - wd.y0;
                int first = t.codePointAt(0), last = t.codePointBefore(t.length());
                String cand = null;
                boolean nearRule = false;
                boolean strong1 = "|_¦".indexOf(first) >= 0, strong2 = "|_¦".indexOf(last) >= 0;
                Seg left = vRuleChar(first) ? ruleAtEnd(segs, wd, 0) : null;
                Seg right = left == null && vRuleChar(last) ? ruleAtEnd(segs, wd, 1) : null;
                boolean sure = false;
                if (left != null || (hRuleChar(first) && ruleAtEnd(segs, wd, 2) != null)) {
                    cand = t.substring(Character.charCount(first)).trim();
                    nearRule = true;
                    // "|" / "¦" ngay tại một đường kẻ dọc: chắc chắn là đường kẻ bị đọc thành chữ
                    sure = left != null && (first == '|' || first == '¦');
                } else if (right != null || (hRuleChar(last) && ruleAtEnd(segs, wd, 2) != null)) {
                    cand = t.substring(0, t.length() - Character.charCount(last)).trim();
                    nearRule = true;
                    sure = right != null && (last == '|' || last == '¦');
                } else if (strong1) {
                    cand = t.substring(Character.charCount(first)).trim();
                } else if (strong2) {
                    cand = t.substring(0, t.length() - Character.charCount(last)).trim();
                }
                if (cand == null || cand.length() == 0) break;
                if (!sure) {
                    double fitFull = widthMisfit(t, ink, hgt, wf), fitCand = widthMisfit(cand, ink, hgt, wf);
                    // sai số đo bề rộng ~1,5 điểm ảnh (quy ra em): ở ảnh nhỏ (chữ cao ~15 điểm ảnh) chênh lệch dưới mức đó
                    // không đủ để gọt ký tự thật ("lượng" cạnh đường kẻ ô)
                    double noise = hgt > 0 ? 1.35 / hgt : 0.0;
                    if (fitCand + Math.max(nearRule ? 0.02 : 0.15, noise) >= fitFull) break;
                } else {
                    // khung từ lùi khỏi đường kẻ (và viền nhoè của nó) để mực đường kẻ không tính vào chữ; khung vẫn phải nằm
                    // trong ảnh (từ hẹp hơn 1 điểm ảnh sát mép: ox1 - 1 < 0 làm measureWord đọc ngoài mảng)
                    double pad = 0.5 * (left != null ? left.t : right.t) + 1.0 + 0.12 * s.hc;
                    if (left != null) wd.ox0 = Math.max(0.0, Math.min(Math.max(wd.ox0, left.pos + pad), wd.ox1 - 1.0));
                    else wd.ox1 = Math.min(s.w, Math.max(Math.min(wd.ox1, right.pos - pad), wd.ox0 + 1.0));
                }
                wd.text = cand;
                wd.glyphs = Math.max(1, WordFont.glyphCount(cand));
                changed = true;
                if (sure) measureWord(s, wd, inkLevel);
            }
            if (changed) measureWord(s, wd, inkLevel);
            // hình dạng mực trái hẳn với nội dung đọc được (bề rộng lệch quá 2 lần so với số ký tự ở cỡ chữ suy từ
            // chiều cao): bộ nhận dạng đọc bừa trên hình / nhiều dòng chồng nhau -> bỏ từ, phần mực sẽ thành hình
            if (wd.glyphs >= 2 && wd.inkN > 0) {
                int[] ve = new int[2];
                int vc = WordFont.verticalUnits(wd.text, ve);
                double expH = (ve[0] - ve[1]) / WordFont.UPM;
                int nat = natInkUnits(wd.text);
                if (vc > 0 && expH >= 0.4 && nat > 0) {
                    double natW = nat / WordFont.UPM * wf;
                    double em = (wd.y1 - wd.y0) / expH;
                    double ratio = ((wd.x1 - wd.x0) / em) / natW;
                    if (ratio < 0.5 && ownRows(s, wd, natW, expH, em0)) {
                        measureWord(s, wd, inkLevel);
                        em = (wd.y1 - wd.y0) / expH;
                        ratio = ((wd.x1 - wd.x0) / em) / natW;
                    }
                    // (khung bé tí so với chữ của trang: bộ nhận dạng đặt khung sai chỗ)
                    if (ratio < 0.5 || ratio > 2.0 || (em0 > 0 && em < 0.3 * em0)) {
                        wd.drop = true;
                        continue;
                    }
                }
            }
            // một ký tự mà hình dạng mực khác hẳn ký tự đó (rộng / hẹp hơn 2,5 lần so với tỷ lệ rộng : cao của nó) hoặc to
            // gấp 2,5 lần chữ của trang: bộ nhận dạng đọc một hình thành chữ (vòng con dấu thành "(", nét ký thành "/"...)
            // -> bỏ từ, phần mực thành hình
            if (wd.glyphs == 1 && wd.inkN > 0) {
                int[] ve = new int[2];
                int vc = WordFont.verticalUnits(wd.text, ve);
                double expH = (ve[0] - ve[1]) / WordFont.UPM;
                int nat = natInkUnits(wd.text);
                if (vc > 0 && expH >= 0.25 && nat > 0 && wd.y1 > wd.y0) {
                    double natW = nat / WordFont.UPM * wf;
                    double ratio = ((wd.x1 - wd.x0) / (wd.y1 - wd.y0)) / (natW / expH);
                    if (ratio < 0.5 && ownRows(s, wd, natW, expH, em0)) {
                        measureWord(s, wd, inkLevel);
                        ratio = ((wd.x1 - wd.x0) / (wd.y1 - wd.y0)) / (natW / expH);
                    }
                    if (ratio < 0.4 || ratio > 2.5 || (em0 > 0 && (wd.y1 - wd.y0) / expH > 2.5 * em0)) {
                        wd.drop = true;
                        continue;
                    }
                }
            }
            // mực màu liền một mạch mà đọc ra nhiều chữ: chữ ký / nét bút, không phải chữ in (từ của lượt nhận dạng lại
            // thì không xét: lượt đó chỉ đọc cụm mực chữ, nét lớn kiểu chữ ký đã thành hình; chữ viết tay bút xanh liền nét
            // là chữ thật)
            // (chữ in màu cỡ thường ở ảnh nhỏ / mờ cũng dính nét: chỉ xét khi chữ to hơn hẳn chữ của trang như nét ký)
            if (wd.colored && wd.glyphs >= 3 && wd.pass == 0) {
                int[] ve = new int[2];
                int vc = WordFont.verticalUnits(wd.text, ve);
                double expH = (ve[0] - ve[1]) / WordFont.UPM;
                boolean big = !(em0 > 0) || vc == 0 || expH < 0.4 || (wd.y1 - wd.y0) / expH > 1.25 * em0;
                if (big) {
                    int comps = inkComponents(s, (int) wd.x0, (int) wd.y0, (int) wd.x1, (int) wd.y1);
                    if (comps * 2 < wd.glyphs) wd.drop = true;
                }
            }
        }
    }

    /**
     * Dòng chấm (dòng điền "........" của biểu mẫu) mà bộ nhận dạng không đọc ra: chuỗi >= 5 chấm nhỏ (<= 0,3 cỡ chữ) nằm
     * ngang thẳng hàng, cách nhau không quá 0,9 cỡ chữ (khe đều), ngoài khung các từ và đường kẻ, không sát mép ảnh; chuỗi
     * ngắn (< 12 chấm) phải đứng cạnh một từ của cùng dòng -> thêm một "từ" gồm các dấu chấm phủ đúng bề rộng đó (số dấu
     * chấm theo bề rộng dấu chấm Times New Roman ở cỡ chữ điển hình của trang). Không có bước này dòng chấm thành hình
     * trong Word. Chấm bị chữ viết tay đè lên dính vào nét chữ nên chuỗi tách làm hai bên chữ viết tay (chữ đó được nhận
     * dạng lại riêng).
     */
    static void findLeaders(Scan s, ArrayList<W> ws, int inkLevel) {
        int aw = s.aw, ah = s.ah, k = s.k;
        if (aw < 16 || ah < 16 || ws.size() > 6000) return;
        int nA = aw * ah;
        byte[] m = new byte[nA];
        int any = 0;
        for (int i = 0; i < nA; i++) {
            if ((s.amin[i] & 255) >= s.tq) continue;
            int a = s.hId[i], b = s.vId[i];
            if ((a > 0 && s.hKeep[a]) || (b > 0 && s.vKeep[b])) continue;
            m[i] = 1;
            any++;
        }
        if (any == 0) return;
        double hcA = s.hc / k;
        // khung các từ (khung của bộ nhận dạng lẫn khung mực, nới thêm: khung của bộ nhận dạng có thể hụt mất đỉnh / chân
        // chữ, phần chữ thò ra ngoài khung không được thành "dấu chấm")
        int padY = Math.max(1, (int) Math.round(0.2 * hcA));
        for (W wd : ws) {
            if (wd.drop) continue;
            int x0 = Math.max(0, (int) Math.floor(Math.min(wd.ox0, wd.x0) / k) - 1);
            int y0 = Math.max(0, (int) Math.floor(Math.min(wd.oy0, wd.y0) / k) - padY);
            int x1 = Math.min(aw, (int) Math.ceil(Math.max(wd.ox1, wd.x1) / k) + 1);
            int y1 = Math.min(ah, (int) Math.ceil(Math.max(wd.oy1, wd.y1) / k) + padY);
            for (int y = y0; y < y1; y++) for (int x = x0; x < x1; x++) m[y * aw + x] = 0;
        }
        int dotMax = Math.max(2, (int) Math.round(0.3 * hcA));
        int[] lab = new int[nA], queue = new int[nA];
        ArrayList<int[]> dots = new ArrayList<>();   // {x0, y0, x1, y1} (ảnh phân tích, kể cả hai đầu)
        for (int start = 0; start < nA; start++) {
            if (m[start] == 0 || lab[start] != 0) continue;
            int head = 0, tail = 0;
            queue[tail++] = start;
            lab[start] = 1;
            int minX = aw, maxX = -1, minY = ah, maxY = -1;
            boolean small = true;
            while (head < tail) {
                int i = queue[head++];
                int x = i % aw, y = i / aw;
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
                if (maxX - minX >= dotMax || maxY - minY >= dotMax) small = false;
                for (int dy = -1; dy <= 1; dy++) {
                    int yy = y + dy;
                    if (yy < 0 || yy >= ah) continue;
                    for (int dx = -1; dx <= 1; dx++) {
                        int xx = x + dx;
                        if (xx < 0 || xx >= aw) continue;
                        int j = yy * aw + xx;
                        if (m[j] != 0 && lab[j] == 0) {
                            lab[j] = 1;
                            queue[tail++] = j;
                        }
                    }
                }
            }
            if (small) dots.add(new int[]{minX, minY, maxX, maxY});
        }
        if (dots.size() < 5) return;
        Collections.sort(dots, new Comparator<int[]>() {
            @Override
            public int compare(int[] a, int[] b) {
                if (a[0] != b[0]) return a[0] < b[0] ? -1 : 1;
                return a[1] < b[1] ? -1 : (a[1] > b[1] ? 1 : 0);
            }
        });
        int nd = dots.size();
        boolean[] used = new boolean[nd];
        double tolY = Math.max(1.0, 0.15 * hcA), gapMax = Math.max(2.0, 0.9 * hcA);
        double em0 = typicalEm(ws);
        if (!(em0 > 0)) em0 = 1.4 * s.hc;
        double adv = WordFont.advanceUnits(".", WordFont.REGULAR) / WordFont.UPM;
        double inkDot = natInkUnits(".") / WordFont.UPM;
        int idx = 0;
        for (W wd : ws) idx = Math.max(idx, wd.idx + 1);
        int[] chain = new int[nd];
        for (int i = 0; i < nd; i++) {
            if (used[i]) continue;
            int n = 0;
            chain[n++] = i;
            int last = i;
            while (true) {
                int[] L = dots.get(last);
                double cy = (L[1] + L[3]) / 2.0;
                int best = -1;
                double bestGap = Double.MAX_VALUE;
                for (int j = last + 1; j < nd; j++) {
                    int[] D = dots.get(j);
                    if (D[0] > L[2] + gapMax + 1) break;
                    if (used[j]) continue;
                    double gap = D[0] - L[2] - 1;
                    if (gap < 0 || gap > gapMax || Math.abs((D[1] + D[3]) / 2.0 - cy) > tolY) continue;
                    if (gap < bestGap) {
                        bestGap = gap;
                        best = j;
                    }
                }
                if (best < 0) break;
                chain[n++] = best;
                last = best;
            }
            if (n < 5) continue;
            // cách đều: khe lớn nhất không quá 2,5 lần khe trung vị (+1 điểm ảnh) — chấm thật đều tay / đều máy
            double[] gaps = new double[n - 1];
            for (int q = 1; q < n; q++) gaps[q - 1] = dots.get(chain[q])[0] - dots.get(chain[q - 1])[2] - 1;
            double[] sg = gaps.clone();
            java.util.Arrays.sort(sg);
            if (sg[n - 2] > 2.5 * sg[(n - 1) / 2] + 1.0) continue;
            int x0 = Integer.MAX_VALUE, y0 = Integer.MAX_VALUE, x1 = -1, y1 = -1;
            for (int q = 0; q < n; q++) {
                int[] D = dots.get(chain[q]);
                used[chain[q]] = true;
                x0 = Math.min(x0, D[0]);
                y0 = Math.min(y0, D[1]);
                x1 = Math.max(x1, D[2]);
                y1 = Math.max(y1, D[3]);
            }
            double fx0 = x0 * k, fx1 = (x1 + 1) * k, fy0 = y0 * k, fy1 = (y1 + 1) * k;
            // vệt lấm tấm ở mép giấy / mép máy quét không phải dòng chấm; dòng chấm ngắn phải đứng cạnh chữ của cùng dòng
            // (nhãn "Họ tên: ....", "Số: ....") — dòng chấm dài (>= 12 chấm) thì có thể đứng một mình
            if (fy0 < 0.02 * s.h || fy1 > 0.98 * s.h || fx0 < 0.01 * s.w || fx1 > 0.99 * s.w) continue;
            if (n < 12) {
                double cyF = (fy0 + fy1) / 2.0;
                boolean beside = false;
                for (W o : ws) {
                    if (o.drop || cyF < o.oy0 || cyF > o.oy1 + 0.25 * (o.oy1 - o.oy0)) continue;
                    if (Math.max(o.ox0 - fx1, fx0 - o.ox1) <= 4.0 * em0) {
                        beside = true;
                        break;
                    }
                }
                if (!beside) continue;
            }
            int count = Math.max(3, (int) rnd(((fx1 - fx0) / em0 - inkDot) / adv) + 1);
            StringBuilder sb = new StringBuilder();
            for (int q = 0; q < count; q++) sb.append('.');
            W wd = new W();
            wd.text = sb.toString();
            wd.glyphs = count;
            wd.ox0 = fx0;
            wd.oy0 = Math.max(0.0, fy0 - 1.0);
            wd.ox1 = Math.min(s.w, fx1);
            wd.oy1 = Math.min(s.h, fy1 + 1.0);
            wd.line = -1;
            wd.idx = idx++;
            measureWord(s, wd, inkLevel);
            if (wd.inkN <= 0) continue;
            // chân dấu chấm nằm trên đường chân chữ; khung cao như chữ thường (để nối dòng với chữ / chữ viết tay bên cạnh)
            wd.base = wd.y1;
            wd.y0 = Math.min(wd.y0, wd.base - 0.75 * em0);
            wd.leader = true;
            ws.add(wd);
        }
    }

    // ================================================================== khử nghiêng

    /** Góc nghiêng của trang (radian, dương = nội dung quay theo chiều kim đồng hồ): từ đường kẻ, không có thì từ dòng chữ. */
    static double estimateSkew(Scan s, ArrayList<W> ws, ArrayList<Seg> segs) {
        ArrayList<double[]> votes = new ArrayList<>();   // {góc, trọng số}
        double total = 0;
        for (Seg sg : segs) {
            double len = sg.b - sg.a;
            if (len < 8.0 * s.hc) continue;
            votes.add(new double[]{sg.h ? sg.slope : -sg.slope, len});
            total += len;
        }
        if (total < 0.5 * Math.max(s.w, s.h)) {
            // dòng chữ theo bộ nhận dạng: khớp đường thẳng qua tâm đáy các từ
            votes.clear();
            ArrayList<W> sorted = new ArrayList<>();
            for (W wd : ws) if (!wd.drop && wd.line >= 0) sorted.add(wd);
            Collections.sort(sorted, new Comparator<W>() {
                @Override
                public int compare(W a, W b) {
                    if (a.line != b.line) return a.line < b.line ? -1 : 1;
                    return a.idx < b.idx ? -1 : (a.idx > b.idx ? 1 : 0);
                }
            });
            int i = 0;
            while (i < sorted.size()) {
                int j = i;
                while (j + 1 < sorted.size() && sorted.get(j + 1).line == sorted.get(i).line) j++;
                int cnt = j - i + 1;
                if (cnt >= 4) {
                    double sx = 0, sy = 0, sxx = 0, sxy = 0, minX = Double.MAX_VALUE, maxX = -Double.MAX_VALUE;
                    for (int q = i; q <= j; q++) {
                        W wd = sorted.get(q);
                        double x = (wd.x0 + wd.x1) / 2.0, y = (wd.y0 + wd.y1) / 2.0;
                        sx += x;
                        sy += y;
                        sxx += x * x;
                        sxy += x * y;
                        minX = Math.min(minX, x);
                        maxX = Math.max(maxX, x);
                    }
                    double den = cnt * sxx - sx * sx;
                    if (maxX - minX >= 0.2 * s.w && Math.abs(den) > 1e-9) {
                        votes.add(new double[]{(cnt * sxy - sx * sy) / den, maxX - minX});
                    }
                }
                i = j + 1;
            }
        }
        if (votes.isEmpty()) return 0.0;
        // trung vị có trọng số
        Collections.sort(votes, new Comparator<double[]>() {
            @Override
            public int compare(double[] a, double[] b) {
                return a[0] < b[0] ? -1 : (a[0] > b[0] ? 1 : 0);
            }
        });
        double sum = 0;
        for (double[] v : votes) sum += v[1];
        double acc = 0, slope = 0;
        for (double[] v : votes) {
            acc += v[1];
            if (acc * 2 >= sum) {
                slope = v[0];
                break;
            }
        }
        // nghiêng dưới 0,1 độ coi như thẳng; quá 8 độ thì không tin
        if (Math.abs(slope) < 0.0017 || Math.abs(slope) > 0.14) return 0.0;
        return StrictMath.atan(slope);
    }

    static void deskewSeg(Scan s, Seg sg) {
        if (s.sn == 0) return;
        double mid = (sg.a + sg.b) / 2.0, half = (sg.b - sg.a) / 2.0;
        double x = sg.h ? mid : sg.pos, y = sg.h ? sg.pos : mid;
        double nx = s.rx(x, y), ny = s.ry(x, y);
        // độ dốc riêng còn lại sau khi quay cả trang (hướng (1, slope) / (slope, 1) quay góc -skew)
        double sl = sg.slope;
        if (sg.h) {
            sg.pos = ny;
            sg.a = nx - half;
            sg.b = nx + half;
            double den = s.cs + sl * s.sn;
            sg.slope = Math.abs(den) > 1e-9 ? (sl * s.cs - s.sn) / den : 0.0;
        } else {
            sg.pos = nx;
            sg.a = ny - half;
            sg.b = ny + half;
            double den = s.cs - sl * s.sn;
            sg.slope = Math.abs(den) > 1e-9 ? (sl * s.cs + s.sn) / den : 0.0;
        }
    }

    /** Vị trí (ngang: y, dọc: x) của đường kẻ tại toạ độ t dọc theo nó, tính cả độ dốc riêng (đường hơi nghiêng / cong). */
    static double posAt(Seg sg, double t) {
        return sg.pos + sg.slope * (t - (sg.a + sg.b) / 2.0);
    }

    static void deskewWord(Scan s, W wd) {
        if (s.sn == 0) return;
        double mx = (wd.x0 + wd.x1) / 2.0, my = (wd.y0 + wd.y1) / 2.0;
        double hw = (wd.x1 - wd.x0) / 2.0, hh = (wd.y1 - wd.y0) / 2.0;
        double nx = s.rx(mx, my), ny = s.ry(mx, my);
        if (!Double.isNaN(wd.base)) wd.base = s.ry(mx, wd.base);
        wd.x0 = nx - hw;
        wd.x1 = nx + hw;
        wd.y0 = ny - hh;
        wd.y1 = ny + hh;
    }

    // ================================================================== bảng (lattice)

    static final Comparator<Seg> BY_POS = new Comparator<Seg>() {
        @Override
        public int compare(Seg a, Seg b) {
            if (a.pos != b.pos) return a.pos < b.pos ? -1 : 1;
            return a.a < b.a ? -1 : (a.a > b.a ? 1 : 0);
        }
    };
    static final Comparator<Seg> BY_A = new Comparator<Seg>() {
        @Override
        public int compare(Seg a, Seg b) {
            if (a.a != b.a) return a.a < b.a ? -1 : 1;
            return a.pos < b.pos ? -1 : (a.pos > b.pos ? 1 : 0);
        }
    };

    /** Gộp các đường kẻ cùng hướng nằm thẳng hàng thành đoạn dài nhất có thể. */
    static ArrayList<Seg> mergeRules(ArrayList<Seg> rules, double snap, double join, double minLen) {
        ArrayList<Seg> sorted = new ArrayList<>(rules);
        Collections.sort(sorted, BY_POS);
        ArrayList<Seg> out = new ArrayList<>();
        int i = 0, n = sorted.size();
        while (i < n) {
            int j = i;
            double min = sorted.get(i).pos, max = min;
            while (j + 1 < n && sorted.get(j + 1).pos - max <= snap && sorted.get(j + 1).pos - min <= snap * 2.5) {
                j++;
                max = sorted.get(j).pos;
            }
            double sw = 0, sv = 0;
            ArrayList<Seg> items = new ArrayList<>();
            for (int q = i; q <= j; q++) {
                Seg r = sorted.get(q);
                double wt = Math.max(0.5, r.b - r.a);
                sw += wt;
                sv += r.pos * wt;
                items.add(r);
            }
            double center = sv / sw;
            Collections.sort(items, BY_A);
            Seg cur = null;
            for (Seg r : items) {
                if (cur != null && r.a <= cur.b + join) {
                    if (r.b > cur.b) cur.b = r.b;
                    if (r.b - r.a > cur.longest) {
                        cur.longest = r.b - r.a;
                        cur.t = r.t;
                        cur.slope = r.slope;
                        cur.kr = r.kr;
                        cur.kg = r.kg;
                        cur.kl = r.kl;
                    }
                    cur.ids = joinIds(cur.ids, r.ids);
                } else {
                    cur = seg(r.h, center, r.a, r.b, r.t);
                    cur.slope = r.slope;
                    cur.kr = r.kr;
                    cur.kg = r.kg;
                    cur.kl = r.kl;
                    cur.ids = joinIds(null, r.ids);
                    out.add(cur);
                }
            }
            i = j + 1;
        }
        for (int q = out.size() - 1; q >= 0; q--) if (out.get(q).b - out.get(q).a < minLen) out.remove(q);
        return out;
    }

    static int[] joinIds(int[] a, int[] b) {
        if (b == null || b.length == 0) return a;
        if (a == null || a.length == 0) return b.clone();
        int[] o = java.util.Arrays.copyOf(a, a.length + b.length);
        System.arraycopy(b, 0, o, a.length, b.length);
        return o;
    }

    static int ufFind(int[] p, int i) {
        while (p[i] != i) {
            p[i] = p[p[i]];
            i = p[i];
        }
        return i;
    }

    static void ufUnion(int[] p, int a, int b) {
        a = ufFind(p, a);
        b = ufFind(p, b);
        if (a != b) p[b] = a;
    }

    /** Gom các giá trị gần nhau (<= tol, cả nhóm không rộng quá 2,5 tol) thành một, lấy trung bình. */
    static double[] uniqueSorted(ArrayList<Double> values, double tol) {
        int n = values.size();
        double[] v = new double[n];
        for (int i = 0; i < n; i++) v[i] = values.get(i);
        java.util.Arrays.sort(v);
        double[] out = new double[n];
        int m = 0, i = 0;
        while (i < n) {
            int j = i;
            double sum = v[i];
            while (j + 1 < n && v[j + 1] - v[j] <= tol && v[j + 1] - v[i] <= tol * 2.5) {
                j++;
                sum += v[j];
            }
            out[m++] = sum / (j - i + 1);
            i = j + 1;
        }
        return java.util.Arrays.copyOf(out, m);
    }

    static boolean near(ArrayList<Double> arr, double v, double tol) {
        for (double x : arr) if (Math.abs(x - v) <= tol) return true;
        return false;
    }

    static boolean nearA(double[] arr, double v, double tol) {
        for (double x : arr) if (Math.abs(x - v) <= tol) return true;
        return false;
    }

    /** v nằm ngoài khoảng [đầu, cuối] của dãy vị trí đã sắp xếp (dãy có ít hơn 2 phần tử: luôn ngoài). */
    static boolean outside(double[] sorted, double v) {
        return sorted.length < 2 || v < sorted[0] || v > sorted[sorted.length - 1];
    }

    /**
     * Đầu mút (end, tại vị trí along của đường vuông góc) chạm một đường kẻ của `segs` tính theo vị trí cục bộ của đường
     * đó (đường hơi nghiêng: vị trí trung vị của nó cách xa đầu mút nhưng tại đúng chỗ giao thì chạm).
     */
    static boolean meets(ArrayList<Seg> segs, double end, double along, double tol) {
        for (Seg sg : segs) {
            if (along < sg.a - tol || along > sg.b + tol) continue;
            if (Math.abs(posAt(sg, along) - end) <= tol) return true;
        }
        return false;
    }

    /** Đường kẻ phủ cạnh lưới [lo, hi] tại vị trí pos (>= EDGE_COVER): trả về đoạn phủ nhiều nhất, null nếu không đủ. */
    static Seg cover(ArrayList<Seg> segs, double pos, double lo, double hi, double snap) {
        double len = 0, bestO = 0;
        Seg best = null;
        for (Seg sg : segs) {
            if (Math.abs(sg.pos - pos) > snap * 1.5) continue;
            double o = Math.min(sg.b, hi) - Math.max(sg.a, lo);
            if (o > 0) {
                len += o;
                if (best == null || o > bestO) {
                    bestO = o;
                    best = sg;
                }
            }
        }
        return len >= (hi - lo) * EDGE_COVER ? best : null;
    }

    static double thick(ArrayList<Seg> segs, double pos, double snap) {
        double t = 0;
        for (Seg sg : segs) if (Math.abs(sg.pos - pos) <= snap * 1.5) t = Math.max(t, sg.t);
        return t;
    }

    /** Dựng lưới bảng từ một nhóm đường kẻ chạm nhau; null nếu không thành bảng (không có ô nào kín bốn phía). */
    static Tbl buildTable(ArrayList<Seg> hs, ArrayList<Seg> vs, double snap, double touch) {
        ArrayList<Double> xsRaw = new ArrayList<>(), ysRaw = new ArrayList<>();
        for (Seg v : vs) xsRaw.add(v.pos);
        for (Seg hgt : hs) ysRaw.add(hgt.pos);
        double[] xs0 = uniqueSorted(xsRaw, snap), ys0 = uniqueSorted(ysRaw, snap);
        // đường lưới: vị trí đường kẻ + đầu mút đường kẻ không chạm đường vuông góc nào
        // (đầu mút lơ lửng nằm GIỮA hai đường vuông góc: đường kẻ bị đứt ở chỗ chữ viết tay đè lên, không phải mép một ô
        // riêng -> không thêm đường lưới; viền ô vẫn tính theo độ phủ của đường kẻ trên cạnh ô)
        ArrayList<Double> extraX = new ArrayList<>(), extraY = new ArrayList<>();
        for (Seg hgt : hs) {
            if (!nearA(xs0, hgt.a, touch) && !meets(vs, hgt.a, hgt.pos, touch) && outside(xs0, hgt.a) && !near(extraX, hgt.a, touch)) extraX.add(hgt.a);
            if (!nearA(xs0, hgt.b, touch) && !meets(vs, hgt.b, hgt.pos, touch) && outside(xs0, hgt.b) && !near(extraX, hgt.b, touch)) extraX.add(hgt.b);
        }
        for (Seg v : vs) {
            if (!nearA(ys0, v.a, touch) && !meets(hs, v.a, v.pos, touch) && outside(ys0, v.a) && !near(extraY, v.a, touch)) extraY.add(v.a);
            if (!nearA(ys0, v.b, touch) && !meets(hs, v.b, v.pos, touch) && outside(ys0, v.b) && !near(extraY, v.b, touch)) extraY.add(v.b);
        }
        for (double x : xs0) extraX.add(x);
        for (double y : ys0) extraY.add(y);
        double[] xs = uniqueSorted(extraX, snap), ys = uniqueSorted(extraY, snap);
        int m = xs.length - 1, n = ys.length - 1;
        if (m < 1 || n < 1 || m > 200 || n > 400) return null;
        Seg[][] vEdge = new Seg[m + 1][n], hEdge = new Seg[n + 1][m];
        for (int i = 0; i <= m; i++) for (int j = 0; j < n; j++) vEdge[i][j] = cover(vs, xs[i], ys[j], ys[j + 1], snap);
        for (int j = 0; j <= n; j++) for (int i = 0; i < m; i++) hEdge[j][i] = cover(hs, ys[j], xs[i], xs[i + 1], snap);
        // gộp các ô lưới không bị đường kẻ ngăn
        int[] uf = new int[m * n];
        for (int i = 0; i < m * n; i++) uf[i] = i;
        for (int j = 0; j < n; j++) {
            for (int i = 0; i < m; i++) {
                if (i + 1 < m && vEdge[i + 1][j] == null) ufUnion(uf, j * m + i, j * m + i + 1);
                if (j + 1 < n && hEdge[j + 1][i] == null) ufUnion(uf, j * m + i, (j + 1) * m + i);
            }
        }
        // chia mỗi vùng thành hình chữ nhật (tham lam theo hàng)
        Tbl t = new Tbl();
        t.owner = new int[m * n];
        java.util.Arrays.fill(t.owner, -1);
        for (int j = 0; j < n; j++) {
            for (int i = 0; i < m; i++) {
                if (t.owner[j * m + i] >= 0) continue;
                int region = ufFind(uf, j * m + i);
                int c1 = i;
                while (c1 + 1 < m && t.owner[j * m + c1 + 1] < 0 && ufFind(uf, j * m + c1 + 1) == region && vEdge[c1 + 1][j] == null) c1++;
                int r1 = j;
                while (r1 + 1 < n) {
                    boolean ok = true;
                    for (int q = i; q <= c1 && ok; q++) {
                        if (t.owner[(r1 + 1) * m + q] >= 0 || ufFind(uf, (r1 + 1) * m + q) != region || hEdge[r1 + 1][q] != null) ok = false;
                    }
                    // hình chữ nhật không được bị đường kẻ dọc cắt ở hàng mới
                    for (int q = i + 1; q <= c1 && ok; q++) if (vEdge[q][r1 + 1] != null) ok = false;
                    if (!ok) break;
                    r1++;
                }
                TCell c = new TCell();
                c.c0 = i;
                c.c1 = c1;
                c.r0 = j;
                c.r1 = r1;
                int index = t.cells.size();
                for (int jj = j; jj <= r1; jj++) for (int ii = i; ii <= c1; ii++) t.owner[jj * m + ii] = index;
                t.cells.add(c);
            }
        }
        // viền: một cạnh ô có viền khi mọi cạnh lưới dọc theo nó đều có đường kẻ
        boolean[][] claimedH = new boolean[n + 1][m], claimedV = new boolean[m + 1][n];
        int closed = 0;
        for (TCell c : t.cells) {
            double top = Double.MAX_VALUE, bottom = Double.MAX_VALUE, left = Double.MAX_VALUE, right = Double.MAX_VALUE;
            double topT = 0, bottomT = 0, leftT = 0, rightT = 0;
            for (int i = c.c0; i <= c.c1; i++) {
                if (hEdge[c.r0][i] == null) top = -1;
                else topT = Math.max(topT, hEdge[c.r0][i].t);
                if (hEdge[c.r1 + 1][i] == null) bottom = -1;
                else bottomT = Math.max(bottomT, hEdge[c.r1 + 1][i].t);
            }
            for (int j = c.r0; j <= c.r1; j++) {
                if (vEdge[c.c0][j] == null) left = -1;
                else leftT = Math.max(leftT, vEdge[c.c0][j].t);
                if (vEdge[c.c1 + 1][j] == null) right = -1;
                else rightT = Math.max(rightT, vEdge[c.c1 + 1][j].t);
            }
            c.bTop = top < 0 ? 0 : Math.max(0.5, topT);
            c.bBottom = bottom < 0 ? 0 : Math.max(0.5, bottomT);
            c.bLeft = left < 0 ? 0 : Math.max(0.5, leftT);
            c.bRight = right < 0 ? 0 : Math.max(0.5, rightT);
            if (c.bTop > 0) for (int i = c.c0; i <= c.c1; i++) claimedH[c.r0][i] = true;
            if (c.bBottom > 0) for (int i = c.c0; i <= c.c1; i++) claimedH[c.r1 + 1][i] = true;
            if (c.bLeft > 0) for (int j = c.r0; j <= c.r1; j++) claimedV[c.c0][j] = true;
            if (c.bRight > 0) for (int j = c.r0; j <= c.r1; j++) claimedV[c.c1 + 1][j] = true;
            if (c.bTop > 0 && c.bBottom > 0 && c.bLeft > 0 && c.bRight > 0) closed++;
            c.x0 = xs[c.c0];
            c.x1 = xs[c.c1 + 1];
            c.y0 = ys[c.r0];
            c.y1 = ys[c.r1 + 1];
        }
        if (closed == 0) return null;
        // mẩu đường kẻ không thành viền ô nào: vẽ như đường kẻ rời
        for (int j = 0; j <= n; j++) {
            for (int i = 0; i < m; i++) {
                Seg e = hEdge[j][i];
                if (e != null && !claimedH[j][i]) t.extra.add(seg(true, ys[j], xs[i], xs[i + 1], e.t));
            }
        }
        for (int i = 0; i <= m; i++) {
            for (int j = 0; j < n; j++) {
                Seg e = vEdge[i][j];
                if (e != null && !claimedV[i][j]) t.extra.add(seg(false, xs[i], ys[j], ys[j + 1], e.t));
            }
        }
        t.xs = xs;
        t.ys = ys;
        t.cols = m;
        t.rows = n;
        t.hT = new double[n + 1];
        t.vT = new double[m + 1];
        for (int j = 0; j <= n; j++) t.hT[j] = thick(hs, ys[j], snap);
        for (int i = 0; i <= m; i++) t.vT[i] = thick(vs, xs[i], snap);
        t.x0 = xs[0];
        t.x1 = xs[m];
        t.y0 = ys[0];
        t.y1 = ys[n];
        return t;
    }

    /** Tìm các bảng trong tập đường kẻ; đường kẻ không thuộc bảng nào đưa vào `loose`. */
    static ArrayList<Tbl> detectTables(Scan s, ArrayList<Seg> segs, ArrayList<Seg> loose) {
        double snap = SNAP_K * s.hc, join = JOIN_K * s.hc, touch = TOUCH_K * s.hc;
        ArrayList<Seg> hIn = new ArrayList<>(), vIn = new ArrayList<>();
        for (Seg sg : segs) {
            if (sg.h) hIn.add(sg);
            else vIn.add(sg);
        }
        ArrayList<Seg> hs = mergeRules(hIn, snap, join, 1.5 * s.hc), vs = mergeRules(vIn, snap, join, 1.5 * s.hc);
        int nh = hs.size(), nv = vs.size();
        int[] uf = new int[nh + nv];
        for (int i = 0; i < nh + nv; i++) uf[i] = i;
        for (int i = 0; i < nh; i++) {
            Seg hgt = hs.get(i);
            for (int q = 0; q < nv; q++) {
                Seg v = vs.get(q);
                // vị trí cục bộ tại chỗ giao (đường hơi nghiêng / cong: mép bảng ở góc giấy quăn)
                double vx = posAt(v, hgt.pos), hy = posAt(hgt, vx);
                if (vx >= hgt.a - touch && vx <= hgt.b + touch && hy >= v.a - touch && hy <= v.b + touch) ufUnion(uf, i, nh + q);
            }
        }
        ArrayList<Tbl> tables = new ArrayList<>();
        boolean[] done = new boolean[nh + nv];
        double pageArea = (double) s.w * s.h;
        for (int i = 0; i < nh + nv; i++) {
            int root = ufFind(uf, i);
            if (done[root]) continue;
            done[root] = true;
            ArrayList<Seg> gh = new ArrayList<>(), gv = new ArrayList<>();
            for (int q = 0; q < nh + nv; q++) {
                if (ufFind(uf, q) != root) continue;
                if (q < nh) gh.add(hs.get(q));
                else gv.add(vs.get(q - nh));
            }
            Tbl t = null;
            if (gh.size() >= 2 && gv.size() >= 2) t = buildTable(gh, gv, snap, touch);
            // một khung đơn quanh gần hết trang là khung trang, không phải bảng
            if (t != null && t.cells.size() == 1 && (t.x1 - t.x0) * (t.y1 - t.y0) > pageArea * 0.45) t = null;
            if (t != null) {
                tables.add(t);
            } else {
                loose.addAll(gh);
                loose.addAll(gv);
            }
        }
        Collections.sort(tables, new Comparator<Tbl>() {
            @Override
            public int compare(Tbl a, Tbl b) {
                if (a.y0 != b.y0) return a.y0 < b.y0 ? -1 : 1;
                return a.x0 < b.x0 ? -1 : (a.x0 > b.x0 ? 1 : 0);
            }
        });
        return tables;
    }

    /**
     * Từ của bộ nhận dạng vắt qua đường kẻ dọc giữa hai ô của bảng: chữ viết tay của hai cột liền nhau (nét đè lên đường kẻ
     * mảnh / màu) bị đọc thành MỘT từ — "25.00050.000" = đơn giá + thành tiền, "Phần2" = đơn vị + số lượng, "2Må" = số thứ
     * tự + tên hàng (ML Kit, hoá đơn thử trên máy ảo) — nên cả hai vào một ô, ô bên cạnh trống. Tách từ đó tại đường kẻ:
     * mực của từ (trong khung của bộ nhận dạng, không tính đường kẻ) chia theo các đường kẻ (toạ độ đã khử nghiêng); số ký tự
     * mỗi phần theo bước tiến Times New Roman sao cho khớp tỷ lệ bề rộng mực các phần. Mỗi phần phải có mực rõ (rộng >= 0,2
     * cỡ chữ) và ít nhất một ký tự; không tách trước dấu kết hợp. Trả về danh sách từ mới (khung mỗi phần theo mực của nó
     * trên ảnh gốc, giữ dòng / độ tin cậy / lượt) để phân tích lại; null nếu không có từ nào phải tách.
     */
    static ArrayList<Word> splitAcrossRules(Scan s, ArrayList<W> ws, ArrayList<Tbl> tables, List<Word> words) {
        java.util.IdentityHashMap<Word, ArrayList<Word>> parts = null;
        double em = s.hc / 0.6;
        for (W wd : ws) {
            if (wd.drop || wd.src == null || wd.glyphs < 2 || !(wd.x1 > wd.x0)) continue;
            int n = wd.text.codePointCount(0, wd.text.length());
            if (n < 2 || n > 64) continue;
            double mx = (wd.x0 + wd.x1) / 2.0, my = (wd.y0 + wd.y1) / 2.0;
            Tbl t = null;
            for (Tbl c : tables) {
                if (cellOfPoint(c, mx, my) >= 0) {
                    t = c;
                    break;
                }
            }
            if (t == null) continue;
            int j = 0;
            while (j + 1 < t.rows && my >= t.ys[j + 1]) j++;
            // các đường kẻ dọc nằm trong khung mực của từ, ngăn hai ô KHÁC nhau của hàng này và có kẻ thật
            double[] bs = new double[t.cols];
            int nb = 0;
            for (int i = 1; i < t.cols; i++) {
                double xb = t.xs[i];
                if (xb <= wd.x0 || xb >= wd.x1) continue;
                int a = t.owner[j * t.cols + i - 1], b = t.owner[j * t.cols + i];
                if (a < 0 || b < 0 || a == b) continue;
                if (!(t.cells.get(a).bRight > 0 || t.cells.get(b).bLeft > 0)) continue;
                bs[nb++] = xb;
            }
            if (nb == 0) continue;
            int ns = nb + 1;
            double[] dMin = new double[ns], dMax = new double[ns];
            int[] oMin = new int[ns], oMax = new int[ns], cnt = new int[ns];
            java.util.Arrays.fill(dMin, Double.MAX_VALUE);
            java.util.Arrays.fill(dMax, -Double.MAX_VALUE);
            java.util.Arrays.fill(oMin, Integer.MAX_VALUE);
            java.util.Arrays.fill(oMax, Integer.MIN_VALUE);
            int bx0 = Math.max(0, (int) Math.floor(wd.ox0)), bx1 = Math.min(s.w, (int) Math.ceil(wd.ox1));
            int by0 = Math.max(0, (int) Math.floor(wd.oy0)), by1 = Math.min(s.h, (int) Math.ceil(wd.oy1));
            for (int y = by0; y < by1; y++) {
                for (int x = bx0; x < bx1; x++) {
                    if (!s.boxInk(x, y, false)) continue;
                    double d = s.rx(x + 0.5, y + 0.5);
                    int q = 0;
                    while (q < nb && d >= bs[q]) q++;
                    cnt[q]++;
                    if (d < dMin[q]) dMin[q] = d;
                    if (d > dMax[q]) dMax[q] = d;
                    if (x < oMin[q]) oMin[q] = x;
                    if (x > oMax[q]) oMax[q] = x;
                }
            }
            boolean ok = true;
            double total = 0;
            double[] wseg = new double[ns];
            for (int q = 0; q < ns && ok; q++) {
                wseg[q] = cnt[q] > 0 ? dMax[q] - dMin[q] + 1.0 : 0.0;
                if (cnt[q] < 4 || wseg[q] < 0.2 * em) ok = false;
                total += wseg[q];
            }
            if (!ok || !(total > 0)) continue;
            // bước tiến (Times New Roman) của từng tiền tố: vị trí tách = ranh giới mã ký tự khớp tỷ lệ bề rộng mực
            int[] cps = new int[n];
            for (int i = 0, k = 0; i < wd.text.length(); k++) {
                cps[k] = wd.text.codePointAt(i);
                i += Character.charCount(cps[k]);
            }
            int[] pre = new int[n + 1];
            for (int k = 0; k < n; k++) {
                int u = WordFont.index(cps[k]);
                pre[k + 1] = pre[k] + (u == -2 ? 0 : WordFont.advanceUnits(new String(cps, k, 1), WordFont.REGULAR));
            }
            if (pre[n] <= 0) continue;
            // từ toàn chữ số + dấu phân cách (tiền, số lượng): bề rộng chữ số viết tay to nhỏ khác nhau, tỷ lệ bề rộng có thể
            // lệch một ký tự ("30.0006" | "0,000") -> một đường kẻ thì ưu tiên chỗ tách cho hai số đúng dạng ("30.000" |
            // "60,000") trong khoảng lệch 0,15 quanh tỷ lệ bề rộng
            boolean numeric = true;
            for (int k = 0; k < n && numeric; k++) numeric = (cps[k] >= '0' && cps[k] <= '9') || cps[k] == '.' || cps[k] == ',';
            int[] cut = new int[nb];
            int last = 0;
            double acc = 0;
            for (int q = 0; q < nb && ok; q++) {
                acc += wseg[q];
                double target = acc / total;
                int best = -1, bestNum = -1;
                double bd = Double.MAX_VALUE, bdNum = Double.MAX_VALUE;
                // còn chỗ cho mỗi phần phía sau ít nhất một ký tự
                for (int k = last + 1; k <= n - (nb - q); k++) {
                    if (WordFont.index(cps[k]) == -2) continue;
                    double dd = Math.abs((double) pre[k] / pre[n] - target);
                    if (dd < bd) {
                        bd = dd;
                        best = k;
                    }
                    if (numeric && nb == 1 && dd <= 0.15 && dd < bdNum && wellFormedNumber(cps, 0, k) && wellFormedNumber(cps, k, n)) {
                        bdNum = dd;
                        bestNum = k;
                    }
                }
                if (bestNum >= 0) best = bestNum;
                if (best < 0) ok = false;
                else {
                    cut[q] = best;
                    last = best;
                }
            }
            if (!ok) continue;
            Word o = wd.src;
            float oy0 = Math.min(o.y0, o.y1), oy1 = Math.max(o.y0, o.y1);
            ArrayList<Word> list = new ArrayList<>();
            int from = 0;
            for (int q = 0; q < ns; q++) {
                int to = q < nb ? cut[q] : n;
                Word nw = new Word(new String(cps, from, to - from), oMin[q], oy0, oMax[q] + 1, oy1, o.line);
                nw.conf = o.conf;
                nw.pass = o.pass;
                nw.keepEnds = true;
                list.add(nw);
                from = to;
            }
            if (parts == null) parts = new java.util.IdentityHashMap<>();
            parts.put(o, list);
        }
        if (parts == null) return null;
        ArrayList<Word> out = new ArrayList<>();
        for (Word o : words) {
            ArrayList<Word> p = o == null ? null : parts.get(o);
            if (p != null) out.addAll(p);
            else out.add(o);
        }
        return out;
    }

    /** cps[from, to) là một số viết đúng dạng: chữ số liền nhau, hoặc nhóm đầu 1-3 chữ số rồi các nhóm ".ddd" / ",ddd". */
    static boolean wellFormedNumber(int[] cps, int from, int to) {
        if (to <= from) return false;
        int group = 0;
        boolean sep = false;
        for (int k = from; k < to; k++) {
            int c = cps[k];
            if (c >= '0' && c <= '9') {
                group++;
            } else if (c == '.' || c == ',') {
                if (group == 0 || (sep && group != 3) || (!sep && group > 3)) return false;
                sep = true;
                group = 0;
            } else {
                return false;
            }
        }
        return group > 0 && (!sep || group == 3);
    }

    /** Chỉ số ô chứa điểm (x, y); -1 nếu điểm nằm ngoài bảng. */
    static int cellOfPoint(Tbl t, double x, double y) {
        if (x < t.x0 || x > t.x1 || y < t.y0 || y > t.y1) return -1;
        int i = 0;
        while (i + 1 < t.cols && x >= t.xs[i + 1]) i++;
        int j = 0;
        while (j + 1 < t.rows && y >= t.ys[j + 1]) j++;
        return t.owner[j * t.cols + i];
    }

    // ================================================================== dòng chữ

    static final Comparator<W> BY_X = new Comparator<W>() {
        @Override
        public int compare(W a, W b) {
            if (a.x0 != b.x0) return a.x0 < b.x0 ? -1 : 1;
            if (a.y0 != b.y0) return a.y0 < b.y0 ? -1 : 1;
            return a.idx < b.idx ? -1 : (a.idx > b.idx ? 1 : 0);
        }
    };

    /**
     * Gom các từ của một vùng chứa thành dòng: duyệt từ trái sang phải, mỗi từ nối vào dòng có từ cuối chồng dọc với nó
     * (>= 50% chiều cao từ thấp hơn) và gần nó nhất về bên trái — chịu được trang hơi nghiêng. tables != null: không nối
     * hai từ nằm hai bên một bảng.
     */
    static ArrayList<Row> chainRows(ArrayList<W> ws, ArrayList<Tbl> tables) {
        ArrayList<W> sorted = new ArrayList<>(ws);
        Collections.sort(sorted, BY_X);
        ArrayList<Row> rows = new ArrayList<>();
        for (W wd : sorted) {
            Row best = null;
            double bestGap = Double.MAX_VALUE;
            double hw = wd.y1 - wd.y0;
            for (Row r : rows) {
                W last = r.ws.get(r.ws.size() - 1);
                double hl = last.y1 - last.y0;
                double ov = Math.min(wd.y1, last.y1) - Math.max(wd.y0, last.y0);
                double minH = Math.min(hw, hl);
                if (ov < 0.5 * minH) continue;
                double gap = wd.x0 - last.x1;
                // (chồng ngang tính theo từ cao hơn: dấu chấm đứng sát chữ thấp hơn chữ nhiều lần)
                if (gap < -0.5 * Math.max(minH, 0.5 * Math.max(hw, hl))) continue;
                if (tables != null && tableBetween(tables, last, wd)) continue;
                if (gap < bestGap) {
                    bestGap = gap;
                    best = r;
                }
            }
            if (best == null) {
                best = new Row();
                rows.add(best);
            }
            best.ws.add(wd);
        }
        double[] hs = new double[64];
        for (Row r : rows) {
            r.x0 = Double.MAX_VALUE;
            r.y0 = Double.MAX_VALUE;
            r.x1 = -Double.MAX_VALUE;
            r.y1 = -Double.MAX_VALUE;
            int n = r.ws.size();
            if (hs.length < n) hs = new double[n * 2];
            for (int i = 0; i < n; i++) {
                W wd = r.ws.get(i);
                r.x0 = Math.min(r.x0, wd.x0);
                r.x1 = Math.max(r.x1, wd.x1);
                r.y0 = Math.min(r.y0, wd.y0);
                r.y1 = Math.max(r.y1, wd.y1);
                r.glyphs += wd.glyphs;
                hs[i] = wd.oy1 - wd.oy0;
            }
            // chia khúc tại khoảng trống lớn (>= 1,5 em; em sơ bộ = chiều cao khung của bộ nhận dạng): mỗi khúc sẽ bắt
            // đầu bằng một tab và có kiểu chữ riêng (tiêu ngữ hai cột, nhãn - giá trị)
            double em0 = Math.max(4.0, median(hs, n));
            Part cur = null;
            for (int i = 0; i < n; i++) {
                W wd = r.ws.get(i);
                if (cur == null || wd.x0 - r.ws.get(i - 1).x1 >= 1.5 * em0) {
                    cur = new Part();
                    cur.x0 = wd.x0;
                    r.parts.add(cur);
                }
                cur.ws.add(wd);
                cur.x1 = wd.x1;
                cur.glyphs += wd.glyphs;
            }
        }
        Collections.sort(rows, new Comparator<Row>() {
            @Override
            public int compare(Row a, Row b) {
                double ya = (a.y0 + a.y1) / 2.0, yb = (b.y0 + b.y1) / 2.0;
                if (ya != yb) return ya < yb ? -1 : 1;
                return a.x0 < b.x0 ? -1 : (a.x0 > b.x0 ? 1 : 0);
            }
        });
        return rows;
    }

    static boolean tableBetween(ArrayList<Tbl> tables, W a, W b) {
        double y0 = Math.max(a.y0, b.y0), y1 = Math.min(a.y1, b.y1);
        for (Tbl t : tables) {
            if (t.y1 < y0 || t.y0 > y1) continue;
            if (t.x0 >= a.x1 - 1 && t.x1 <= b.x0 + 1) return true;
            // bảng nằm chắn giữa (một phần)
            double mid = (t.x0 + t.x1) / 2.0;
            if (mid > a.x1 && mid < b.x0) return true;
        }
        return false;
    }

    static double median(double[] v, int n) {
        if (n == 0) return 0.0;
        double[] c = java.util.Arrays.copyOf(v, n);
        java.util.Arrays.sort(c);
        return (n & 1) == 1 ? c[n / 2] : (c[n / 2 - 1] + c[n / 2]) / 2.0;
    }

    /** Trung vị có trọng số của các cặp {giá trị, trọng số}. */
    static double wmedian(ArrayList<double[]> items) {
        if (items.isEmpty()) return 0.0;
        ArrayList<double[]> list = new ArrayList<>(items);
        Collections.sort(list, new Comparator<double[]>() {
            @Override
            public int compare(double[] a, double[] b) {
                return a[0] < b[0] ? -1 : (a[0] > b[0] ? 1 : 0);
            }
        });
        double sum = 0;
        for (double[] e : list) sum += e[1];
        double acc = 0;
        for (double[] e : list) {
            acc += e[1];
            if (acc * 2 >= sum) return e[0];
        }
        return list.get(list.size() - 1)[0];
    }

    static void setMetrics(W wd, int style) {
        wd.adv = WordFont.advanceUnits(wd.text, style);
        wd.lsb = WordFont.lsbUnits(wd.text, style);
        wd.rsb = WordFont.rsbUnits(wd.text, style);
    }

    /**
     * Kiểu chữ của mọi dòng, tính theo từng khúc: đường chân chữ của dòng; chữ nghiêng (hình chiếu theo cột sắc hơn
     * khi nắn nghiêng lại); nét đậm (bề dày nét / cỡ chữ so với trung vị cả trang); cỡ chữ (theo bề rộng mực của các
     * từ với số đo Times New Roman; khúc ngắn thì theo chiều cao thân chữ nhân hệ số hiệu chỉnh của trang); rồi gom cỡ
     * chữ về vài cỡ chính của trang.
     */
    static void styleRows(ArrayList<Row> rows, Geometry g) {
        double[] tmp = new double[64];
        ArrayList<Part> parts = new ArrayList<>();
        // ---- đường chân chữ của dòng + em theo chiều cao, màu của từng khúc
        for (Row r : rows) {
            int n = r.ws.size();
            if (tmp.length < n) tmp = new double[n * 2];
            int c = 0;
            for (W wd : r.ws) if (!Double.isNaN(wd.base)) tmp[c++] = wd.base;
            ArrayList<double[]> rowEms = new ArrayList<>();
            for (W wd : r.ws) if (wd.emH > 0) rowEms.add(new double[]{wd.emH, wd.glyphs});
            if (c > 0) {
                r.base = median(tmp, c);
            } else {
                // không từ nào đo được: đáy khung mực trừ phần đuôi chữ
                double em = !rowEms.isEmpty() ? wmedian(rowEms) : (r.y1 - r.y0) / (WordFont.CAP_HEIGHT + WordFont.DESCENT);
                r.base = r.y1 - WordFont.DESCENT * em;
            }
            for (Part pt : r.parts) {
                ArrayList<double[]> ems = new ArrayList<>();
                int colored = 0, col = 0;
                double s0 = 0, s1 = 0, s2 = 0;
                boolean printed = hasPrinted(pt), text = hasText(pt);
                pt.sg = 0;
                for (W wd : pt.ws) {
                    if (sized(wd, printed, text)) pt.sg += wd.glyphs;
                    if (wd.emH > 0 && sized(wd, printed, text)) ems.add(new double[]{wd.emH, wd.glyphs});
                    if (wd.colored) {
                        colored += wd.glyphs;
                        col = wd.color;
                    }
                    if (wd.leader) continue;
                    s0 += wd.sh0;
                    s1 += wd.sh1;
                    s2 += wd.sh2;
                }
                pt.emH = wmedian(ems);
                pt.color = colored * 2 > pt.glyphs ? col : 0;
                pt.reread = false;
                if (!printed) for (W wd : pt.ws) if (wd.pass > 0) pt.reread = true;
                // nghiêng: nắn nghiêng làm hình chiếu sắc hơn so với để nguyên (chữ viết tay: không xét)
                pt.italic = !pt.reread && s0 > 0 && pt.glyphs >= 3 && Math.max(s1, s2) > s0;
                for (W wd : pt.ws) wd.italic = pt.italic;
                parts.add(pt);
            }
        }
        // ---- em sơ bộ theo bề rộng (chưa biết đậm)
        for (Part pt : parts) {
            for (W wd : pt.ws) setMetrics(wd, WordFont.style(false, pt.italic));
            pt.emW = widthEm(pt);
        }
        // ---- nét đậm: bề dày nét so với cỡ chữ. Cỡ theo CHIỀU CAO: phông rộng hơn Times New Roman thì chữ thường rộng hơn
        // nhiều, chữ hoa thì không, nên cỡ theo bề rộng làm mọi chữ hoa in thường ("VAY", "CỘNG") trông như in đậm
        ArrayList<double[]> ratios = new ArrayList<>();
        for (Part pt : parts) {
            double em = pt.emH > 0 ? pt.emH : pt.emW;
            if (!(em >= 14.0) || pt.reread) continue;
            for (W wd : pt.ws) if (wd.stroke > 0 && wd.glyphs >= 2 && !wd.leader && wd.pass == 0) ratios.add(new double[]{wd.stroke / em, wd.glyphs});
        }
        double ref = wmedian(ratios);
        if (ref > 0) {
            for (Part pt : parts) {
                double em = pt.emH > 0 ? pt.emH : pt.emW;
                if (!(em >= 14.0) || pt.reread) continue;
                int boldG = 0, tot = 0;
                for (W wd : pt.ws) {
                    if (!(wd.stroke > 0) || wd.glyphs < 2 || wd.leader || wd.pass > 0) continue;
                    tot += wd.glyphs;
                    wd.bold = wd.stroke / em > (heightKind(wd.text) == 2 ? BOLD_CUT_CAPS : BOLD_CUT) * ref;
                    if (wd.bold) boldG += wd.glyphs;
                }
                if (tot == 0) continue;
                int nw = pt.ws.size();
                if (boldG * 10 >= tot * 7) {
                    pt.bold = true;
                    for (W wd : pt.ws) wd.bold = true;
                } else {
                    // đậm một phần: chỉ nhận cụm từ đậm ở đầu khúc (nhãn kiểu "Điều 1.", "Kính gửi:")
                    int lead = 0;
                    while (lead < nw && (pt.ws.get(lead).bold || (pt.ws.get(lead).glyphs < 2 && lead > 0))) lead++;
                    boolean rest = false;
                    for (int i = lead; i < nw; i++) rest |= pt.ws.get(i).bold && pt.ws.get(i).glyphs >= 4;
                    if (lead < 1 || boldG * 10 < tot * 2 || rest) lead = 0;
                    for (int i = 0; i < nw; i++) pt.ws.get(i).bold = i < lead;
                }
            }
        }
        // ---- em theo bề rộng với số đo đúng kiểu
        ArrayList<double[]> rho = new ArrayList<>();
        for (Part pt : parts) {
            for (W wd : pt.ws) setMetrics(wd, WordFont.style(wd.bold, pt.italic));
            pt.emW = widthEm(pt);
            if (pt.emW > 0 && pt.emH > 0 && pt.sg >= 12 && !pt.reread) rho.add(new double[]{pt.emW / pt.emH, pt.sg});
        }
        // hệ số trang: em theo bề rộng / em theo chiều cao (1 với Times New Roman; khác 1 khi phông gốc rộng / hẹp hơn)
        double k = rho.size() >= 3 ? clampD(wmedian(rho), 0.8, 1.25) : 1.0;
        ArrayList<double[]> sizes = new ArrayList<>();
        int[] ve = new int[2];
        for (Part pt : parts) {
            double em;
            if (pt.emW > 0 && pt.sg >= 12) em = pt.emW;
            else if (pt.emH > 0 && pt.emW > 0 && pt.sg >= 5) em = (pt.emH * k + pt.emW) / 2.0;
            else if (pt.emH > 0) em = pt.emH * k;
            else if (pt.emW > 0 && pt.sg >= 4) em = pt.emW;
            else {
                // một hai ký tự: theo chiều cao khung mực (chữ số / chữ hoa cao bằng chữ hoa)
                double hgt = 0;
                boolean printed = hasPrinted(pt), text = hasText(pt);
                for (W wd : pt.ws) {
                    if (!sized(wd, printed, text)) continue;
                    // (dấu gạch đầu dòng, dấu chấm, dòng gạch: thấp hơn chữ nhiều lần, không nói lên cỡ chữ)
                    int vc = WordFont.verticalUnits(wd.text, ve);
                    if (wd.leader || vc == 0 || ve[0] - ve[1] < 0.25 * WordFont.UPM) continue;
                    hgt = Math.max(hgt, wd.y1 - wd.y0);
                }
                em = hgt / WordFont.CAP_HEIGHT * k;
            }
            // không đo được cỡ (khúc chỉ có dấu gạch / dòng điền): theo khúc bên cạnh hoặc cỡ chính của trang, tính ở dưới
            pt.sizeless = !(em > 0);
            pt.size = clampD(em * g.scale, 4.0, 96.0);
            if (pt.sg >= 12 && !pt.reread) sizes.add(new double[]{pt.size, pt.sg});
        }
        // ---- gom cỡ chữ: lần lượt lấy cỡ nhiều chữ nhất, hút các khúc lệch <= 6% về nó
        ArrayList<Double> modes = new ArrayList<>();
        ArrayList<double[]> pool = new ArrayList<>(sizes);
        while (!pool.isEmpty() && modes.size() < 8) {
            double best = 0, bestW = -1;
            for (double[] a : pool) {
                double wsum = 0;
                for (double[] b : pool) if (Math.abs(b[0] - a[0]) <= 0.035 * a[0]) wsum += b[1];
                if (wsum > bestW || (wsum == bestW && a[0] < best)) {
                    bestW = wsum;
                    best = a[0];
                }
            }
            // tâm của cụm = trung bình có trọng số
            double sw = 0, sv = 0;
            for (double[] b : pool) {
                if (Math.abs(b[0] - best) <= 0.06 * best) {
                    sw += b[1];
                    sv += b[0] * b[1];
                }
            }
            double center = sv / sw;
            double m = rnd(center * 2.0) / 2.0;
            // cỡ chữ văn bản thường là số nguyên: lệch dưới 0,3 pt thì lấy số nguyên
            double whole = rnd(center);
            if (Math.abs(center - whole) <= 0.3) m = whole;
            if (!modes.contains(m)) modes.add(m);
            for (int i = pool.size() - 1; i >= 0; i--) if (Math.abs(pool.get(i)[0] - best) <= 0.06 * best) pool.remove(i);
        }
        for (Part pt : parts) {
            double tol = pt.sg >= 12 ? 0.07 : (pt.sg >= 4 ? 0.08 : 0.35);
            double pick = -1, bd = Double.MAX_VALUE;
            for (double m : modes) {
                double d = Math.abs(m - pt.size);
                if (d <= tol * pt.size && d < bd) {
                    bd = d;
                    pick = m;
                }
            }
            if (pick > 0) pt.size = pick;
            else pt.size = Math.max(4.0, rnd(pt.size * 2.0) / 2.0);
            // chữ viết tay: nét to, cao thấp tuỳ tay -> không lớn hơn cỡ chữ chính của trang (ô bảng không phình ra)
            if (pt.reread && !modes.isEmpty()) pt.size = Math.min(pt.size, modes.get(0));
        }
        for (Row r : rows) {
            double side = 0;
            for (Part pt : r.parts) if (!pt.sizeless && !pt.reread) side = Math.max(side, pt.size);
            for (Part pt : r.parts) if (pt.sizeless) pt.size = side > 0 ? side : (modes.isEmpty() ? 12.0 : modes.get(0));
        }
        for (Row r : rows) {
            r.size = 0;
            for (Part pt : r.parts) r.size = Math.max(r.size, pt.size);
        }
    }

    /**
     * Phông gốc rộng hơn Times New Roman (máy chữ / Courier, Verdana, chữ đậm nét rộng) mà giãn dòng đơn: cỡ chữ suy từ bề
     * rộng lớn hơn cả bước dòng, các dòng trong Word đè lên nhau và dòng quá sát rơi vào hộp chữ. Cỡ chữ nào có từ một phần
     * ba số dòng cách dòng bên cạnh ít hơn cỡ chữ thì cả nhóm hạ xuống vừa bước dòng chung; dòng nào còn sát hơn cỡ đó thì
     * hạ riêng. Phần bề rộng thiếu bù bằng giãn chữ (makePara). Phông có bề rộng như Times New Roman (xét cả trang lẫn
     * riêng nhóm cỡ chữ đó) thì giữ nguyên cỡ: bản gốc cũng giãn dòng sát như vậy.
     */
    static void fitPitch(ArrayList<Row> freeRows, ArrayList<Tbl> tables, ArrayList<Row> allRows, Geometry g) {
        measurePitch(freeRows, g);
        for (Tbl t : tables) for (TCell c : t.cells) measurePitch(c.rows, g);
        ArrayList<Double> sizes = new ArrayList<>();
        for (Row r : allRows) if (r.pitch > 0 && !sizes.contains(r.size)) sizes.add(r.size);
        ArrayList<double[]> page = new ArrayList<>();
        for (Row r : allRows) addWidths(r, page);
        boolean widePage = wmedian(page) > WIDE_FONT;
        for (double m : sizes) {
            ArrayList<Double> tight = new ArrayList<>();
            ArrayList<double[]> wide = new ArrayList<>();
            int all = 0;
            for (Row r : allRows) {
                if (r.size != m || !(r.pitch > 0)) continue;
                all++;
                if (r.pitch < m) tight.add(r.pitch);
                addWidths(r, wide);
            }
            if (tight.isEmpty() || !(widePage || wmedian(wide) > WIDE_FONT)) continue;
            Collections.sort(tight);
            double common = tight.size() * 3 >= all ? fitSize(tight.get(tight.size() / 4), m) : m;
            for (Row r : allRows) {
                double size = r.size == m && r.pitch > 0 && r.pitch < common ? fitSize(r.pitch, m) : common;
                for (Part pt : r.parts) {
                    if (pt.size != m || pt.reread || pt.fit || !(size < m)) continue;
                    pt.size = size;
                    pt.fit = true;
                }
            }
        }
        for (Row r : allRows) {
            r.size = 0;
            for (Part pt : r.parts) r.size = Math.max(r.size, pt.size);
        }
    }

    /** Cỡ chữ (bội 0,5 pt, không dưới 0,6 lần cỡ cũ m) để các dòng cách nhau pitch không đè lên nhau. */
    static double fitSize(double pitch, double m) {
        return Math.max(Math.floor(pitch / FIT_PITCH * 2.0) / 2.0, Math.max(4.0, 0.6 * m));
    }

    /** Các tỉ số em theo bề rộng / em theo chiều cao của các khúc đủ dài trong dòng, kèm số ký tự. */
    static void addWidths(Row r, ArrayList<double[]> out) {
        for (Part pt : r.parts) {
            if (!pt.reread && pt.sg >= 12 && pt.emW > 0 && pt.emH > 0) out.add(new double[]{pt.emW / pt.emH, pt.sg});
        }
    }

    /**
     * Khoảng cách từ chân chữ mỗi dòng tới dòng gần nhất (trên hoặc dưới) chồng với nó theo chiều ngang và cùng cỡ chữ
     * (lệch tới 20%); xa hơn 1,6 lần cỡ chữ (cách đoạn) hoặc gần hơn nửa cỡ chữ (đọc trùng, in đè) thì không tính.
     */
    static void measurePitch(ArrayList<Row> rows, Geometry g) {
        for (Row a : rows) {
            a.pitch = 0;
            for (Row b : rows) {
                double d = Math.abs(b.base - a.base) * g.scale;
                if (b == a || !(d >= 0.5 * a.size) || d > 1.6 * a.size) continue;
                if (Math.abs(a.size - b.size) > 0.2 * Math.max(a.size, b.size)) continue;
                if (Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) < a.size / g.scale) continue;
                if (a.pitch == 0 || d < a.pitch) a.pitch = d;
            }
        }
    }

    /** Em (điểm ảnh) sao cho tổng bề rộng mực của các từ khớp số đo Times New Roman; 0 nếu không đủ dữ liệu. */
    static double widthEm(Part r) {
        double ink = 0, nat = 0;
        boolean printed = hasPrinted(r), text = hasText(r);
        for (W wd : r.ws) {
            if (wd.glyphs < 2 || !sized(wd, printed, text)) continue;
            int u = wd.adv - wd.lsb - wd.rsb;
            if (u <= 0) continue;
            ink += wd.x1 - wd.x0;
            nat += u / WordFont.UPM;
        }
        return nat > 0.5 ? ink / nat : 0.0;
    }

    /**
     * Khúc có từ của lượt nhận dạng đầu (chữ in) lẫn chữ viết tay (lượt 2): cỡ / đậm của khúc chỉ theo chữ in (chữ viết tay
     * to nhỏ tuỳ tay, nét dày).
     */
    static boolean hasPrinted(Part r) {
        // (dòng chấm / dòng gạch để điền đứng cạnh chữ đọc ở lượt 2 không phải chữ in để lấy cỡ)
        for (W wd : r.ws) if (wd.pass == 0 && !wd.leader) return true;
        return false;
    }

    /** Khúc có từ không phải dòng chấm. */
    static boolean hasText(Part r) {
        for (W wd : r.ws) if (!wd.leader) return true;
        return false;
    }

    /**
     * Từ dùng để đo cỡ chữ của khúc: bỏ chữ viết tay khi khúc có chữ in (printed), bỏ dòng chấm khi khúc có chữ khác (text):
     * số dấu chấm suy từ cỡ chữ điển hình của trang, không phải từ cỡ của nhãn đứng trước.
     */
    static boolean sized(W wd, boolean printed, boolean text) {
        return !(printed && wd.pass > 0) && !(text && wd.leader);
    }

    // ================================================================== dòng -> đoạn Word

    static WordDoc.Tok tok(int t, Part pt, W wd) {
        WordDoc.Tok k = new WordDoc.Tok();
        k.t = t;
        k.size = pt.size;
        k.color = pt.color;
        k.bold = wd != null ? wd.bold : pt.bold;
        k.italic = pt.italic;
        k.underline = wd != null && wd.underline;
        return k;
    }

    /**
     * Đoạn Word của một dòng: toạ độ pt; mỗi khúc sau khúc đầu bắt đầu bằng tab tới đúng vị trí; trong một khúc, nếu
     * một giá trị giãn chữ chung giải thích được vị trí mọi từ thì cả khúc là một mẩu chữ, không thì mỗi dấu cách mang
     * độ giãn riêng để từ kế tiếp bắt đầu đúng chỗ (dòng căn đều hai lề).
     */
    static WordDoc.Para makePara(Row r, Geometry g) {
        WordDoc.Para p = new WordDoc.Para();
        p.base = g.oy + r.base * g.scale;
        // kiểu của dấu kết đoạn: khúc nhiều chữ nhất
        Part main = r.parts.get(0);
        for (Part pt : r.parts) if (pt.glyphs > main.glyphs) main = pt;
        p.size = main.size;
        p.bold = main.bold;
        p.italic = main.italic;
        p.color = main.color;
        double pen = 0;
        for (int pi = 0; pi < r.parts.size(); pi++) {
            Part pt = r.parts.get(pi);
            double s = pt.size;
            ArrayList<W> ws = pt.ws;
            int n = ws.size();
            double[] x0 = new double[n], x1 = new double[n], adv = new double[n], lsb = new double[n], rsb = new double[n], sp = new double[n];
            for (int i = 0; i < n; i++) {
                W wd = ws.get(i);
                x0[i] = g.ox + wd.x0 * g.scale;
                x1[i] = g.ox + wd.x1 * g.scale;
                adv[i] = wd.adv / WordFont.UPM * s;
                lsb[i] = wd.lsb / WordFont.UPM * s;
                rsb[i] = wd.rsb / WordFont.UPM * s;
                // dấu cách sau từ i mang kiểu của từ i (đậm chỉ khi từ kế cũng đậm)
                boolean sb = wd.bold && i + 1 < n && ws.get(i + 1).bold;
                sp[i] = WordFont.spaceUnits(WordFont.style(sb, pt.italic)) / WordFont.UPM * s;
            }
            double start = x0[0] - lsb[0];
            if (pi == 0) {
                p.x = start;
            } else {
                WordDoc.Tok tb = tok(WordDoc.T_TAB, pt, null);
                tb.pos = start;
                p.toks.add(tb);
                p.hasTab = true;
            }
            pen = start;
            // giãn chung của cả khúc
            double num = 0, den = 0;
            for (int q = 0; q < n; q++) {
                W wd = ws.get(q);
                num += (x1[q] - x0[q]) - (adv[q] - lsb[q] - rsb[q]);
                den += wd.glyphs - 1;
                if (q > 0) {
                    num += (x0[q] - x1[q - 1]) - (rsb[q - 1] + sp[q - 1] + lsb[q]);
                    den += 2;
                }
            }
            double lo = -0.06 * s, hi = (pt.fit ? 0.25 : 0.12) * s;
            // chữ viết tay (lượt nhận dạng lại): không giãn chữ theo bề rộng nét tay (chữ thưa trông lạ), từng từ vẫn bắt
            // đầu đúng chỗ nhờ giãn dấu cách
            double shared = den > 0 && !pt.reread ? clampD(quant(num / den), lo, hi) : 0.0;
            boolean uniform = !pt.reread;
            for (int q = 0; q < n && uniform; q++) {
                W wd = ws.get(q);
                double wTol = Math.max(1.0, 0.06 * (x1[q] - x0[q]));
                if (Math.abs((x1[q] - x0[q]) - (adv[q] - lsb[q] - rsb[q]) - shared * (wd.glyphs - 1)) > wTol) uniform = false;
                if (q > 0 && Math.abs((x0[q] - x1[q - 1]) - (rsb[q - 1] + sp[q - 1] + lsb[q]) - 2.0 * shared) > Math.max(1.5, 0.12 * s)) uniform = false;
            }
            double letter = shared;
            if (!uniform && !pt.reread) {
                // chữ trước (dấu cách có thể bị kéo giãn do căn đều): trung vị có trọng số của độ giãn từng từ
                ArrayList<double[]> items = new ArrayList<>();
                for (int q = 0; q < n; q++) {
                    W wd = ws.get(q);
                    if (wd.glyphs >= 2) items.add(new double[]{((x1[q] - x0[q]) - (adv[q] - lsb[q] - rsb[q])) / (wd.glyphs - 1), wd.glyphs - 1});
                }
                letter = clampD(quant(wmedian(items)), lo, hi);
            }
            for (int q = 0; q < n; q++) {
                W wd = ws.get(q);
                if (q > 0) {
                    WordDoc.Tok sk = tok(WordDoc.T_SPACE, pt, ws.get(q - 1));
                    sk.bold = ws.get(q - 1).bold && wd.bold;
                    sk.underline = ws.get(q - 1).underline && wd.underline;
                    double extra = shared;
                    if (!uniform) {
                        // bút đang ở `pen`; từ kế bắt đầu tại x0 - lsb
                        extra = quant((x0[q] - lsb[q]) - pen - sp[q - 1]);
                        if (extra < -0.75 * sp[q - 1]) extra = r20(-0.75 * sp[q - 1]);
                    }
                    sk.spacing = extra;
                    p.toks.add(sk);
                    pen += sp[q - 1] + extra;
                }
                WordDoc.Tok tk = tok(WordDoc.T_TEXT, pt, wd);
                tk.text = wd.text;
                tk.spacing = letter;
                p.toks.add(tk);
                pen += adv[q] + letter * wd.glyphs;
            }
        }
        p.x1 = Math.max(p.x + 1.0, pen);
        return p;
    }

    /** Chiều cao hộp dòng tự nhiên của cỡ chữ s (pt). */
    static double lineHeight(double s) {
        return clampD(LINE_K, 1.02, 1.32) * s;
    }

    /**
     * Các dòng của một vùng chứa -> đoạn có hộp dòng chính xác. top: mép trên vùng chứa (dòng không được bắt đầu cao
     * hơn); bottom: mép dưới (hộp dòng cuối không vượt quá).
     */
    static ArrayList<WordDoc.Para> placeRows(ArrayList<Row> rows, double top, double bottom, Geometry g) {
        int n = rows.size();
        ArrayList<WordDoc.Para> out = new ArrayList<>();
        double[] hgt = new double[n], ys = new double[n];
        for (int i = 0; i < n; i++) {
            ys[i] = g.oy + rows.get(i).base * g.scale;
            hgt[i] = lineHeight(rows.get(i).size);
        }
        for (int i = 0; i < n; i++) {
            if (i > 0) hgt[i] = Math.min(hgt[i], ys[i] - ys[i - 1]);
            if (i + 1 < n) hgt[i] = Math.min(hgt[i], ys[i + 1] - ys[i]);
            hgt[i] = Math.max(hgt[i], 1.0);
        }
        for (int i = 0; i < n; i++) {
            double hh = hgt[i];
            double t = ys[i] - 0.8 * hh;
            if (t < top) {
                // chữ bắt đầu cao hơn vùng chứa: dùng hộp thấp hơn
                hh = Math.max(1.0, Math.min(hh, (ys[i] - top) / 0.8));
                t = Math.max(top, ys[i] - 0.8 * hh);
            }
            if (t + hh > bottom) hh = Math.max(1.0, bottom - t);
            WordDoc.Para p = makePara(rows.get(i), g);
            p.top = t;
            p.height = hh;
            out.add(p);
        }
        return out;
    }

    static WordDoc.Block tableBlock(Tbl t, Geometry g) {
        WordDoc.Table wt = new WordDoc.Table();
        int m = t.cols, n = t.rows;
        wt.cols = m;
        wt.rows = n;
        wt.xs = new double[m + 1];
        wt.ys = new double[n + 1];
        wt.hT = new double[n + 1];
        wt.vT = new double[m + 1];
        for (int i = 0; i <= m; i++) {
            wt.xs[i] = g.ox + t.xs[i] * g.scale;
            wt.vT[i] = t.vT[i] * g.scale;
        }
        for (int j = 0; j <= n; j++) {
            wt.ys[j] = g.oy + t.ys[j] * g.scale;
            wt.hT[j] = t.hT[j] * g.scale;
        }
        wt.owner = t.owner.clone();
        // lề trong của bảng: khoảng cách nhỏ nhất giữa đường kẻ trái và chữ (tối đa 5,4 pt)
        double margin = MAX_CELL_MARGIN;
        for (TCell c : t.cells) {
            for (Row r : c.rows) {
                margin = Math.min(margin, (r.x0 - c.x0) * g.scale);
                margin = Math.min(margin, (c.x1 - r.x1) * g.scale);
            }
        }
        margin = Math.max(0.0, r20(margin));
        wt.marL = margin;
        wt.marR = margin;
        for (TCell c : t.cells) {
            WordDoc.Cell wc = new WordDoc.Cell();
            wc.c0 = c.c0;
            wc.c1 = c.c1;
            wc.r0 = c.r0;
            wc.r1 = c.r1;
            wc.x0 = wt.xs[c.c0];
            wc.x1 = wt.xs[c.c1 + 1];
            wc.y0 = wt.ys[c.r0];
            wc.y1 = wt.ys[c.r1 + 1];
            wc.bTop = c.bTop * g.scale;
            wc.bBottom = c.bBottom * g.scale;
            wc.bLeft = c.bLeft * g.scale;
            wc.bRight = c.bRight * g.scale;
            wc.marL = margin;
            wc.marR = margin;
            double interiorTop = wc.y0 + wt.hT[c.r0] / 2.0;
            double interiorBottom = wc.y1 - wt.hT[c.r1 + 1] / 2.0 - 0.5;
            ArrayList<WordDoc.Para> paras = placeRows(c.rows, interiorTop, interiorBottom, g);
            for (WordDoc.Para p : paras) {
                p.align = DocxWriter.alignmentOf(p, wc.x0 + wc.marL, wc.x1 - wc.marR);
                wc.paras.add(p);
            }
            wt.cells.add(wc);
        }
        WordDoc.Block b = new WordDoc.Block();
        b.table = wt;
        b.top = wt.ys[0] - wt.hT[0] / 2.0;
        b.bottom = wt.ys[n] + wt.hT[n] / 2.0;
        b.x0 = wt.xs[0];
        b.x1 = wt.xs[m];
        return b;
    }

    /**
     * Chữ ngoài bảng: xếp vào dòng chảy khi được; dòng nằm cạnh bảng, hoặc quá sát dòng trước (hai cột lệch dòng, chữ in
     * đè) thì thành hộp chữ neo theo trang. Dòng chảy được cắt thành từng khúc giữa các bảng để hộp dòng không lấn vào bảng.
     */
    static void layoutFree(WordDoc.Page page, ArrayList<Row> freeRows, ArrayList<WordDoc.Block> tableBlocks, Geometry g) {
        ArrayList<Row> flow = new ArrayList<>(), boxed = new ArrayList<>();
        for (Row r : freeRows) {
            double hgt = lineHeight(r.size);
            double y = g.oy + r.base * g.scale;
            double top = y - 0.8 * hgt, bottom = y + 0.2 * hgt;
            boolean beside = false;
            for (WordDoc.Block b : tableBlocks) if (top < b.bottom - 0.5 && bottom > b.top + 0.5) beside = true;
            if (beside) boxed.add(r);
            else flow.add(r);
        }
        Collections.sort(flow, new Comparator<Row>() {
            @Override
            public int compare(Row a, Row b) {
                if (a.base != b.base) return a.base < b.base ? -1 : 1;
                return a.x0 < b.x0 ? -1 : (a.x0 > b.x0 ? 1 : 0);
            }
        });
        ArrayList<Row> stack = new ArrayList<>();
        for (Row r : flow) {
            Row prev = stack.isEmpty() ? null : stack.get(stack.size() - 1);
            double need = 0.85 * Math.min(lineHeight(r.size), lineHeight(prev != null ? prev.size : r.size));
            if (prev != null && (r.base - prev.base) * g.scale < need) boxed.add(r);
            else stack.add(r);
        }
        ArrayList<WordDoc.Block> blocks = new ArrayList<>(tableBlocks);
        ArrayList<WordDoc.Block> sortedTables = new ArrayList<>(tableBlocks);
        Collections.sort(sortedTables, new Comparator<WordDoc.Block>() {
            @Override
            public int compare(WordDoc.Block a, WordDoc.Block b) {
                return a.top < b.top ? -1 : (a.top > b.top ? 1 : 0);
            }
        });
        ArrayList<Row> segment = new ArrayList<>();
        double segTop = 0;
        int ti = 0;
        for (int i = 0; i <= stack.size(); i++) {
            Row r = i < stack.size() ? stack.get(i) : null;
            double y = r != null ? g.oy + r.base * g.scale : Double.MAX_VALUE;
            while (ti < sortedTables.size() && (r == null || sortedTables.get(ti).top < y)) {
                flushSegment(blocks, segment, segTop, sortedTables.get(ti).top, g);
                segTop = Math.max(segTop, sortedTables.get(ti).bottom);
                ti++;
            }
            if (r != null) segment.add(r);
        }
        flushSegment(blocks, segment, segTop, page.height, g);
        Collections.sort(blocks, new Comparator<WordDoc.Block>() {
            @Override
            public int compare(WordDoc.Block a, WordDoc.Block b) {
                if (a.top != b.top) return a.top < b.top ? -1 : 1;
                return a.x0 < b.x0 ? -1 : (a.x0 > b.x0 ? 1 : 0);
            }
        });
        // bảng chồng dọc lên nhau (đứng cạnh nhau) không thể cùng nằm trong dòng chảy
        double cursor = -Double.MAX_VALUE;
        for (WordDoc.Block b : blocks) {
            if (b.table != null && b.top < cursor - 0.5) b.overlaps = true;
            else cursor = Math.max(cursor, b.bottom);
        }
        page.blocks.addAll(blocks);
        for (Row r : boxed) {
            ArrayList<Row> one = new ArrayList<>();
            one.add(r);
            WordDoc.Para p = placeRows(one, -Double.MAX_VALUE, Double.MAX_VALUE, g).get(0);
            WordDoc.Box bx = new WordDoc.Box();
            bx.x = p.x;
            bx.y = p.top;
            bx.w = p.x1 - p.x;
            bx.h = p.height;
            bx.para = p;
            page.boxes.add(bx);
        }
    }

    static void flushSegment(ArrayList<WordDoc.Block> blocks, ArrayList<Row> segment, double segTop, double limit, Geometry g) {
        if (segment.isEmpty()) return;
        ArrayList<WordDoc.Para> paras = placeRows(segment, segTop, Double.MAX_VALUE, g);
        for (WordDoc.Para p : paras) {
            if (p.top + p.height > limit) p.height = Math.max(1.0, limit - p.top);
            WordDoc.Block b = new WordDoc.Block();
            b.para = p;
            b.top = p.top;
            b.bottom = p.top + p.height;
            b.x0 = p.x;
            b.x1 = p.x1;
            blocks.add(b);
        }
        segment.clear();
    }

    // ================================================================== gạch chân, hình

    /**
     * Đường kẻ ngang mảnh nằm sát dưới một dòng chữ và dài đúng bằng dòng (hoặc một từ / cụm từ liền nhau của dòng) là gạch
     * chân: đánh dấu các từ đó, bỏ đường kẻ. Trả về các đường kẻ còn lại.
     */
    static ArrayList<Seg> applyUnderlines(Scan s, ArrayList<Row> rows, ArrayList<Seg> loose, Geometry g) {
        ArrayList<Seg> rest = new ArrayList<>();
        for (Row r : rows) for (W wd : r.ws) if (wd.ulBot > 0) wd.underline = true;
        for (Seg sg : loose) {
            boolean used = false;
            if (sg.h) {
                for (Row r : rows) {
                    for (Part pt : r.parts) {
                        double em = pt.size / g.scale;
                        if (sg.t > Math.max(2.0, 0.14 * em)) continue;
                        double dy = sg.pos - r.base;
                        if (dy < 0.02 * em || dy > 0.32 * em) continue;
                        int i0 = -1, i1 = -1;
                        for (int i = 0; i < pt.ws.size(); i++) {
                            if (i0 < 0 && Math.abs(sg.a - pt.ws.get(i).x0) <= 0.45 * em) i0 = i;
                            if (Math.abs(sg.b - pt.ws.get(i).x1) <= 0.45 * em) i1 = i;
                        }
                        if (i0 < 0 || i1 < i0) continue;
                        for (int i = i0; i <= i1; i++) pt.ws.get(i).underline = true;
                        used = true;
                        break;
                    }
                    if (used) break;
                }
            }
            if (!used) rest.add(sg);
        }
        return rest;
    }

    /**
     * Mực còn lại sau khi bỏ đường kẻ và khung các từ đã nhận dạng (con dấu, chữ ký, ảnh, chữ viết tay chưa đọc được): gom
     * các nét gần nhau thành cụm; cụm quá nhỏ (đốm bẩn, dấu câu sót) và vệt sát mép ảnh bỏ qua. Cụm có một nét liền lớn
     * theo cả hai chiều (>= 2,6 cỡ chữ: vòng con dấu, logo, chữ ký to, hình vẽ) là HÌNH. Các cụm còn lại là chữ (viết tay /
     * in) mà bộ nhận dạng chưa đọc được: đánh dấu để nhận dạng lại (Result.rereadImage); cụm chữ nằm trong ô bảng KHÔNG BAO
     * GIỜ thành hình (bảng Word chỉ chứa chữ: đọc lại được thì thành chữ trong ô, không thì bỏ), cụm chữ ngoài bảng vẫn giữ
     * dạng hình để không mất nội dung.
     */
    static void findPictures(Scan s, ArrayList<W> ws, ArrayList<Tbl> tables, WordDoc.Page page, Geometry g, Result res) {
        int aw = s.aw, ah = s.ah, k = s.k;
        if (aw < 16 || ah < 16) return;
        int nA = aw * ah;
        byte[] m = new byte[nA];
        int any = 0;
        for (int i = 0; i < nA; i++) {
            if ((s.amin[i] & 255) >= s.tq) continue;
            int a = s.hId[i], b = s.vId[i];
            if ((a > 0 && s.hKeep[a]) || (b > 0 && s.vKeep[b])) continue;
            m[i] = 1;
            any++;
        }
        if (any == 0) return;
        // bỏ mực trong khung các từ (nới một điểm ảnh phân tích) và quanh đường kẻ
        for (W wd : ws) {
            if (wd.drop) continue;
            int x0 = Math.max(0, (int) Math.floor(Math.min(wd.ox0, wd.x0) / k) - 1), y0 = Math.max(0, (int) Math.floor(wd.oy0 / k) - 1);
            int x1 = Math.min(aw, (int) Math.ceil(Math.max(wd.ox1, wd.x1) / k) + 1);
            int y1 = Math.min(ah, (int) Math.ceil(Math.max(wd.oy1, wd.ulBot) / k) + 1);
            for (int y = y0; y < y1; y++) for (int x = x0; x < x1; x++) m[y * aw + x] = 0;
        }
        for (int y = 0; y < ah; y++) {
            for (int x = 0; x < aw; x++) {
                int i = y * aw + x;
                if (m[i] == 0) continue;
                // sát đường kẻ đã nhận (viền nhoè của đường kẻ)
                boolean nearRule = false;
                for (int dy = -1; dy <= 1 && !nearRule; dy++) {
                    int yy = y + dy;
                    if (yy < 0 || yy >= ah) continue;
                    for (int dx = -1; dx <= 1; dx++) {
                        int xx = x + dx;
                        if (xx < 0 || xx >= aw) continue;
                        int j = yy * aw + xx;
                        int a = s.hId[j], b = s.vId[j];
                        if ((a > 0 && s.hKeep[a]) || (b > 0 && s.vKeep[b])) {
                            nearRule = true;
                            break;
                        }
                    }
                }
                if (nearRule) m[i] = 0;
            }
        }
        byte[] ink = m.clone();
        int[] bb = Retouch.bounds(m, aw, ah);
        if (bb == null) return;
        double hcA = s.hc / k;
        // nét liền lớn theo cả hai chiều (trước khi nở): vòng con dấu, logo, chữ ký to, hình vẽ
        int[] lab = new int[nA], queue = new int[nA];
        byte[] big = new byte[nA];
        double bigLim = 2.6 * hcA;
        for (int start = 0; start < nA; start++) {
            if (ink[start] == 0 || lab[start] != 0) continue;
            int head = 0, tail = 0;
            queue[tail++] = start;
            lab[start] = 1;
            int minX = aw, maxX = -1, minY = ah, maxY = -1;
            while (head < tail) {
                int i = queue[head++];
                int x = i % aw, y = i / aw;
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
                for (int dy = -1; dy <= 1; dy++) {
                    int yy = y + dy;
                    if (yy < 0 || yy >= ah) continue;
                    for (int dx = -1; dx <= 1; dx++) {
                        int xx = x + dx;
                        if (xx < 0 || xx >= aw) continue;
                        int j = yy * aw + xx;
                        if (ink[j] != 0 && lab[j] == 0) {
                            lab[j] = 1;
                            queue[tail++] = j;
                        }
                    }
                }
            }
            if (maxX - minX + 1 >= bigLim && maxY - minY + 1 >= bigLim) for (int q = 0; q < tail; q++) big[queue[q]] = 1;
        }
        java.util.Arrays.fill(lab, 0);
        int d = Math.max(1, (int) Math.round(hcA * 0.6));
        Retouch.dilate(m, aw, ah, d, bb);
        ArrayList<int[]> boxes = new ArrayList<>();   // {x0, y0, x1, y1, số điểm mực, mã cụm, hình?}
        int edge = Math.max(2, (int) Math.round(0.012 * Math.max(aw, ah)));
        int cluster = 0;
        for (int start = 0; start < nA; start++) {
            if (m[start] == 0 || lab[start] != 0) continue;
            int head = 0, tail = 0;
            cluster++;
            queue[tail++] = start;
            lab[start] = cluster;
            int minX = aw, maxX = -1, minY = ah, maxY = -1, cnt = 0;
            boolean graphic = false;
            while (head < tail) {
                int i = queue[head++];
                int x = i % aw, y = i / aw;
                if (ink[i] != 0) {
                    cnt++;
                    if (big[i] != 0) graphic = true;
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                }
                if (x > 0 && m[i - 1] != 0 && lab[i - 1] == 0) {
                    lab[i - 1] = cluster;
                    queue[tail++] = i - 1;
                }
                if (x + 1 < aw && m[i + 1] != 0 && lab[i + 1] == 0) {
                    lab[i + 1] = cluster;
                    queue[tail++] = i + 1;
                }
                if (y > 0 && m[i - aw] != 0 && lab[i - aw] == 0) {
                    lab[i - aw] = cluster;
                    queue[tail++] = i - aw;
                }
                if (y + 1 < ah && m[i + aw] != 0 && lab[i + aw] == 0) {
                    lab[i + aw] = cluster;
                    queue[tail++] = i + aw;
                }
            }
            if (maxX < 0) continue;
            int bw = maxX - minX + 1, bh = maxY - minY + 1;
            // quá nhỏ (đốm bẩn, dấu chấm / dấu thanh sót) thì bỏ; từ cỡ một ký tự trở lên mà bộ nhận dạng bỏ sót thì giữ
            // (kể cả ký tự hẹp như số 1: cao cỡ một chữ, đủ mực)
            if (Math.max(bw, bh) < 0.9 * hcA || cnt < 8) continue;
            boolean tallGlyph = bh >= 0.9 * hcA && bh <= 2.5 * hcA && bw >= Math.max(2.0, 0.18 * hcA) && cnt >= 0.12 * hcA * hcA;
            if (!tallGlyph && (Math.min(bw, bh) < 0.45 * hcA || (double) bw * bh < 0.6 * hcA * hcA)) continue;
            // vệt nằm sát mép ảnh: bóng mép giấy / mép bàn, vết bẩn của máy quét — dải mỏng, dài chạy dọc mép hoặc cụm nhỏ
            // (dưới 4 cỡ chữ) thì bỏ; hình lớn sát lề (con dấu, logo) thì giữ
            boolean atV = minX < edge || maxX >= aw - edge, atH = minY < edge || maxY >= ah - edge;
            if ((atV || atH) && (Math.min(bw, bh) < 1.0 * hcA || Math.max(bw, bh) < 4.0 * hcA)) continue;
            if (atV && bh >= 4 * bw) continue;
            if (atH && bw >= 4 * bh) continue;
            boxes.add(new int[]{minX, minY, maxX, maxY, cnt, cluster, graphic ? 1 : 0});
        }
        // cụm chữ (không phải hình): nhận dạng lại; trong ô bảng thì không thành hình
        byte[] reread = null;
        int nReread = 0;
        boolean[] rr = new boolean[cluster + 1];
        for (int bi = boxes.size() - 1; bi >= 0; bi--) {
            int[] b = boxes.get(bi);
            if (b[6] != 0) continue;
            rr[b[5]] = true;
            nReread++;
            double mx = (b[0] + b[2] + 1) * k / 2.0, my = (b[1] + b[3] + 1) * k / 2.0;
            double nx = s.rx(mx, my), ny = s.ry(mx, my);
            boolean inTable = false;
            for (Tbl t : tables) if (cellOfPoint(t, nx, ny) >= 0) inTable = true;
            if (inTable) boxes.remove(bi);
        }
        if (res != null && nReread > 0) {
            reread = new byte[nA];
            for (int i = 0; i < nA; i++) if (lab[i] > 0 && rr[lab[i]]) reread[i] = 1;
            res.reread = reread;
            res.rereadN = nReread;
        }
        // nhiều quá (trang nhiễu): chỉ giữ các vùng lớn nhất
        Collections.sort(boxes, new Comparator<int[]>() {
            @Override
            public int compare(int[] a, int[] b) {
                long sa = (long) (a[2] - a[0] + 1) * (a[3] - a[1] + 1), sb = (long) (b[2] - b[0] + 1) * (b[3] - b[1] + 1);
                if (sa != sb) return sa > sb ? -1 : 1;
                if (a[1] != b[1]) return a[1] < b[1] ? -1 : 1;
                return a[0] < b[0] ? -1 : (a[0] > b[0] ? 1 : 0);
            }
        });
        while (boxes.size() > MAX_PICTURES) boxes.remove(boxes.size() - 1);
        Collections.sort(boxes, new Comparator<int[]>() {
            @Override
            public int compare(int[] a, int[] b) {
                if (a[1] != b[1]) return a[1] < b[1] ? -1 : 1;
                return a[0] < b[0] ? -1 : (a[0] > b[0] ? 1 : 0);
            }
        });
        for (int[] b : boxes) {
            WordDoc.Pic p = new WordDoc.Pic();
            p.px0 = Math.max(0, (b[0] - 1) * k);
            p.py0 = Math.max(0, (b[1] - 1) * k);
            p.px1 = Math.min(s.w, (b[2] + 2) * k);
            p.py1 = Math.min(s.h, (b[3] + 2) * k);
            // vị trí trên trang: tâm vùng cắt sau khi khử nghiêng
            double mx = (p.px0 + p.px1) / 2.0, my = (p.py0 + p.py1) / 2.0;
            double nx = s.rx(mx, my), ny = s.ry(mx, my);
            double pw = (p.px1 - p.px0) * g.scale, ph = (p.py1 - p.py0) * g.scale;
            p.x = g.ox + nx * g.scale - pw / 2.0;
            p.y = g.oy + ny * g.scale - ph / 2.0;
            p.w = pw;
            p.h = ph;
            page.pics.add(p);
        }
    }
}
