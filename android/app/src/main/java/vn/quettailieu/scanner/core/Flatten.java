package vn.quettailieu.scanner.core;

/**
 * Bộ lọc "Làm phẳng" (Java thuần) cho trang giấy mấp mô / gấp nếp / nhàu:
 * <ol>
 * <li>gỡ ngón tay giữ giấy (Retouch.removeFingers);</li>
 * <li>làm thẳng: trên một bản sao đã làm sạch (chỉ còn nét mực: chữ, bảng biểu, chữ ký, con dấu — bóng mờ nếp gấp, mặt
 * giấy nhàu, vết vân tay, nền giấy thành trắng; đường kẻ bảng nhận dạng theo lưới), dò dòng chữ và đường kẻ bảng bị uốn
 * lượn, khớp một trường dịch chuyển trơn (bình phương tối thiểu trên lưới, năng lượng uốn nhỏ) rồi nắn lại ẢNH GỐC để
 * dòng chữ / đường kẻ thẳng. Trang chụp xoay ngang (dòng chữ chạy dọc) được nhận ra tự động.</li>
 * <li>làm rõ trên ảnh đã nắn theo cách của "Thần kỳ" (nền trắng, chữ đậm, giữ mọi nét — kể cả nét nhạt, dấu thanh,
 * đường kẻ mảnh, chữ in mờ đều, chữ bút chì) rồi chỉ xoá những gì NHẬN RA là vết bẩn (dirtBlocks): vệt nếp gấp / dòng kẻ
 * in sẵn của giấy vở (vạch nhạt, mảnh, thẳng, chạy tới mép ảnh hoặc chéo), mạng vệt của giấy nhàu, bóng đổ, vân tay, và
 * "nút" chỗ hai vệt cắt nhau (dropKnots); chỗ vệt nếp gấp chạy qua chữ thì chia bóng của nó khỏi ảnh (unshade) — vệt mất,
 * nét mực còn nguyên. Các bản trước chỉ giữ những gì nhận ra là nét mực (mọi thứ ngoài mặt nạ giữ
 * thành trắng): chữ in mờ đều / chữ bút chì — không có lõi nét đậm — mất cả đoạn, gạch chân mảnh của biểu mẫu trên
 * trang gợn sóng bị coi là vệt nếp gấp.</li>
 * </ol>
 * Kích thước ảnh giữ nguyên. Bản Swift (Flatten.swift) port 1-1 từ file này; CI so từng điểm ảnh giữa hai bản nên
 * chỉ dùng phép tính cơ bản (+ - * / sqrt, floor) với cùng thứ tự.
 */
public final class Flatten {
    private Flatten() {}

    /** Trường dịch chuyển trơn: điểm ảnh ra (u, v) lấy màu tại (u + dx, v + dy) của ảnh vào (nội suy song tuyến tính). */
    public static final class Field {
        public int gw, gh;
        /** Nút (i, j) nằm ở (ox + i * step, ox + j * step) trên ảnh. */
        public float step, ox;
        public float[] dx, dy;
        /** Chẩn đoán: số dòng chữ, đường kẻ ngang, đường kẻ dọc được dùng; dịch chuyển lớn nhất (điểm ảnh); trang xoay ngang. */
        public int lines, hrules, vrules;
        public float maxShift;
        public boolean rotated;
    }

    // ------------------------------------------------------------------ ngưỡng làm sạch
    // (độ sáng chia cho nền giấy, lượng tử 0..255 ứng với 0..1)

    /**
     * Lõi nét chữ nhạt: tối hơn 0,70 lần nền giấy và thuộc một cụm gọn cỡ chữ (ảnh chụp mờ, bản photo nhạt); trang chữ
     * nhạt nâng tới 0,76 theo độ đậm phổ biến của tâm nét + 0,17.
     */
    static final int SEED_Q = 179, SEED_MAX_Q = 194, SEED_OFFSET_Q = 43;
    /** Lõi nét đậm: tối hơn 0,52 lần nền giấy (trang chữ nhạt tới 0,62) — luôn được giữ. */
    static final int DARK_Q = 133, DARK_MAX_Q = 158, DARK_OFFSET_Q = 15;
    /** Chỉ xét tâm nét tối hơn 0,62 khi đo độ đậm phổ biến của chữ trên trang. */
    static final int MODE_LIMIT_Q = 158;
    /**
     * Điểm hơi tối chỉ được giữ khi nối với lõi nét: tối hơn 0,80 (phần nhạt của nét chữ mờ) — lan tới được từ lõi trong
     * phạm vi cỡ chữ; tối hơn 0,86 (viền khử răng cưa) — chỉ sát điểm đã giữ. Vệt nếp gấp nhạt không lan theo được.
     */
    static final int GROW_Q = 204, WEAK_Q = 219;
    /** Mực màu (con dấu, bút xanh) là nội dung. */
    static final float SEED_CHROMA = 0.20f, WEAK_CHROMA = 0.12f;
    /** Ảnh nhỏ (ảnh thu nhỏ của bảng lọc, cạnh dài < 600): nét chữ chỉ còn vài điểm ảnh — mọi điểm tối hơn GROW_Q là lõi. */
    static final int SMALL_L = 600;
    /**
     * Chữ nhỏ (ảnh chụp / ảnh nhập độ phân giải thấp, cỡ chữ <= FINE_HC_LO điểm ảnh): nét chữ chỉ 1-2 điểm ảnh nên dấu
     * thanh, chấm chữ i, dấu câu nhạt hẳn đi và tách khỏi thân chữ. Cụm nhỏ gọn (<= FINE_DIM cỡ chữ) tối hơn ngưỡng
     * nâng dần từ ngưỡng lõi nhạt tới GROW_Q, nằm trong FINE_NEAR cỡ chữ quanh lõi đậm, cũng là lõi. Giảm dần, hết hẳn ở
     * cỡ chữ FINE_HC_HI (trang lớn không đổi).
     */
    static final float FINE_HC_LO = 10f, FINE_HC_HI = 15f, FINE_DIM = 1.5f, FINE_NEAR = 0.6f;
    static final float TONE_BP = 0.20f, TONE_WP = 0.86f;
    /**
     * Vùng quanh chữ (bội số cỡ chữ, ngang / dọc quanh ô có lõi nét chữ) giữ nguyên tông "Thần kỳ" dù bước làm sạch coi là
     * nền và dù nằm trong ô vết bẩn: dấu thanh / dấu mũ tách khỏi thân chữ, phần nhạt của nét chữ mờ, khúc đường kẻ sát
     * chữ. Ngoài vùng này, điểm bước làm sạch không giữ cũng giữ tông đó, trừ khi thuộc ô vết bẩn nhận ra được (vệt nếp
     * gấp, vân tay, bóng mờ, dòng kẻ in sẵn của giấy vở — dirtBlocks) thì thành trắng.
     */
    static final float ZONE_X = 0.4f, ZONE_Y = 0.7f;
    /** Mặt nạ "mực lỏng" (tối hơn 0,90) để tìm đường kẻ bảng mảnh / nhạt. */
    static final int LOOSE_Q = 230;
    /**
     * Điểm thuộc đường kẻ bảng (lưới) tối hơn 0,95 được giữ; bảng kẻ nhạt được làm đậm: v' = 1 - g * (1 - v), g từ 1
     * (độ đậm trung vị của các đường kẻ tối hơn 0,55) tăng dần tới RULE_GAIN (nhạt hơn 0,78) — bảng in rõ không làm đậm
     * thêm (tránh đường kẻ lốm đốm).
     */
    static final int PROTECT_Q = 242;
    static final float RULE_GAIN = 2.5f;
    static final int GAIN_LO_Q = 140, GAIN_HI_Q = 200;
    /** Đường kẻ nhạt hơn trung vị các đường kẻ của bảng quá 0,12 (vệt nếp gấp vắt qua bảng) không thuộc lưới. */
    static final int RULE_DARK_SPREAD_Q = 31;
    /** Đường kẻ (trên ảnh đã nắn) thò ra ngoài phạm vi giao điểm của lưới quá số cỡ chữ này là vệt nếp gấp. */
    static final float OVERHANG = 3f;

    // ------------------------------------------------------------------ tham số làm thẳng

    /**
     * Cạnh dài của ảnh phân tích (điểm ảnh): khối k x k với k = làm tròn(cạnh dài / ANALYSIS_LONG). 1170 để trang cỡ ảnh kết quả
     * thật (A4 300 dpi: 3508) được phân tích ở 1169 như cỡ đã hiệu chỉnh (1000 - 1400); với 1000 thì k = 4, ảnh phân tích chỉ
     * còn 877: trang biểu mẫu gợn sóng không nắn thẳng hết, trang phẳng bị nắn lệch.
     */
    static final int ANALYSIS_LONG = 1170;
    /**
     * Dịch chuyển lớn nhất dưới mức này (phần của cạnh dài; 0,6 milimét trên giấy A4) là sai số đo dòng chữ của một trang
     * phẳng, không phải giấy cong: không nắn, ảnh giữ nguyên từng điểm.
     */
    static final double MIN_SHIFT = 0.002;
    /** Ảnh phân tích nhỏ hơn (ảnh thu nhỏ của bảng lọc): chỉ làm sạch, không nắn. */
    static final int MIN_ANALYSIS = 240;
    /** Số khoảng lưới theo cạnh dài. */
    static final int GRID_CELLS = 36;
    /** Trọng số năng lượng uốn, kéo căng và độ lớn của trường (so với trọng số 1 của mỗi mẫu dòng chữ). */
    static final double LAMBDA_BEND = 0.5, LAMBDA_STRETCH = 0.05, MU = 0.002;
    /** Sai số trung bình (điểm ảnh phân tích) tối thiểu để loại cả một đường không làm thẳng nhất quán được. */
    static final float LINE_LIM = 1.5f;
    static final int CG_ITERS = 400;

    /** Toàn bộ bộ lọc (gồm cả bước nắn thẳng). Trả về trường dịch chuyển đã dùng (null nếu không nắn). */
    public static Field apply(int[] px, int w, int h) {
        return apply(px, w, h, true);
    }

    /**
     * dewarp = false: chỉ gỡ ngón tay + làm rõ, giữ nguyên hình học (màn hình "Xóa thông minh": nét xoá được vẽ trên ảnh
     * chưa nắn và áp trước bộ lọc, nên ảnh xem trước ở đó không được dời điểm ảnh).
     */
    public static Field apply(int[] px, int w, int h, boolean dewarp) {
        if (px == null || w < 16 || h < 16 || px.length < w * h) return null;
        Retouch.removeFingers(px, w, h);
        Prep pr = prepare(px, w, h, true, dewarp);
        if (pr.field != null) remap(px, w, h, pr.field, pr.keep);
        enhance(px, w, h, pr.keep, pr.field != null ? null : pr.an);
        return pr.field;
    }

    /**
     * Chỉ nắn thẳng (gỡ ngón tay + nắn), không làm rõ: dùng khi "Làm phẳng" được kết hợp với bộ lọc màu khác (Thần kỳ,
     * Đen trắng...) — bộ lọc đó lo phần làm rõ trên ảnh đã nắn. Trả về trường đã dùng (null nếu không nắn).
     */
    public static Field dewarp(int[] px, int w, int h) {
        if (px == null || w < 16 || h < 16 || px.length < w * h) return null;
        Retouch.removeFingers(px, w, h);
        Field f = prepare(px, w, h, false, true).field;
        if (f != null) remap(px, w, h, f, null);
        return f;
    }

    /** Ngưỡng làm sạch {tq, dq} theo độ đậm phổ biến của chữ trên trang. */
    static int[] thresholds(byte[] lq, int w, int h) {
        return thresholds(inkMode(lq, w, h));
    }

    /** mode: độ đậm phổ biến của tâm nét chữ (inkMode; -1 = trang không đủ chữ). */
    static int[] thresholds(int mode) {
        int tq = SEED_Q, dq = DARK_Q;
        if (mode >= 0) {
            tq = Math.max(SEED_Q, Math.min(SEED_MAX_Q, mode + SEED_OFFSET_Q));
            dq = Math.max(DARK_Q, Math.min(DARK_MAX_Q, mode + DARK_OFFSET_Q));
        }
        return new int[]{tq, dq};
    }

    /** Kết quả bước chuẩn bị (trên hình học gốc): mặt nạ điểm cần giữ + trường nắn. */
    static final class Prep {
        byte[] keep;
        Field field;
        /** Phân tích (cỡ chữ, lưới bảng) trên hình học gốc. */
        Analysis an;
    }

    /**
     * Làm sạch một bản sao (chỉ còn nét mực — vệt nếp gấp, vân tay, bóng mờ, dòng kẻ in sẵn thành trắng; quyết định trên
     * hình học gốc, nơi vệt nếp gấp còn là vạch thẳng) rồi:
     * keepMask: mặt nạ giữ — mức 2 = điểm bản sao còn giữ (nét mực), mức 1 = vùng quanh chữ (ZONE_X / ZONE_Y — dấu thanh,
     * nét nhạt, khúc đường kẻ sát chữ mà bước làm sạch bỏ), 0 = còn lại;
     * dewarp: dò dòng chữ, đường kẻ bảng trên bản sao và khớp trường nắn (null nếu không đủ dữ liệu / trang đã phẳng).
     */
    static Prep prepare(int[] px, int w, int h, boolean keepMask, boolean dewarp) {
        Prep pr = new Prep();
        int n = w * h;
        int[] cp = new int[n];
        System.arraycopy(px, 0, cp, 0, n);
        Enhancer.Bg bg = Enhancer.backgroundFine(cp, w, h, null);
        byte[] lq = new byte[n];
        byte[] cls = new byte[n];
        normalize(cp, w, h, bg, lq, cls);
        int[] t = thresholds(lq, w, h);
        Analysis an = analyze(lq, w, h, t[0]);
        int d = cleanBlock(w, h);
        int bw = (w + d - 1) / d, bh = (h + d - 1) / d;
        byte[] txt = keepMask ? new byte[bw * bh] : null;
        clean(cp, w, h, bg, lq, cls, t[0], t[1], an, txt);
        lq = null;
        cls = null;
        Retouch.cleanEdges(cp, w, h);
        if (keepMask) {
            float hcFull = an.hc > 0f ? an.hc * an.k : Math.max(w, h) / 90f;
            byte[] zone = dilateXY(txt, bw, bh, Math.max(1, Math.round(ZONE_X * hcFull / d)), Math.max(1, Math.round(ZONE_Y * hcFull / d)));
            byte[] keep = new byte[n];
            for (int y = 0; y < h; y++) {
                int off = y * w, boff = (y / d) * bw;
                for (int x = 0; x < w; x++) {
                    if (cp[off + x] != 0xFFFFFFFF) keep[off + x] = 2;
                    else if (zone[boff + x / d] != 0) keep[off + x] = 1;
                }
            }
            txt = null;
            pr.keep = keep;
        }
        if (dewarp && an.hc > 0f) pr.field = estimate(cp, w, h, an);
        pr.an = an;
        return pr;
    }

    /**
     * Làm rõ theo cách của "Thần kỳ" (chuẩn hoá theo nền giấy, đường cong tông tách mực / giấy, giữ màu mực thật, làm nét):
     * điểm trong mặt nạ giữ giữ tông đó — nét chữ (kể cả nét nhạt, dấu thanh) không bị bỏ; điểm ngoài mặt nạ cũng giữ tông
     * đó (chữ in mờ đều, chữ bút chì, gạch chân mảnh), chỉ điểm thuộc ô vết bẩn nhận ra được (dirtBlocks) thành trắng.
     * Đường kẻ bảng (lưới) luôn được giữ và làm đậm như bản trước (bảng kẻ nhạt / mảnh vẫn rõ). an: phân tích trên cùng hình
     * học (ảnh chưa nắn); null = ảnh đã nắn — phân tích lại: đường kẻ giờ đã thẳng được nhận lại thành lưới và giữ trọn
     * (trang chụp nghiêng / cong: trên ảnh gốc đường kẻ chéo không thành lưới, bước làm sạch chỉ giữ khúc sát chữ — nét đứt).
     */
    static void enhance(int[] px, int w, int h, byte[] keep, Analysis an) {
        int n = w * h;
        Enhancer.Bg bg = Enhancer.backgroundFine(px, w, h, null);
        byte[] lq = new byte[n];
        byte[] cls = new byte[n];
        normalize(px, w, h, bg, lq, cls);
        int mode = inkMode(lq, w, h);
        int tq = thresholds(mode)[0];
        // vệt nếp gấp đậm vắt ngang bảng cũng thẳng ra sau khi nắn, trông như đường kẻ — nhưng nó chạy tiếp ra ngoài bảng tới
        // mép giấy, đường kẻ thật dừng ở viền bảng: bỏ đường thò quá xa ra ngoài lưới (overhang)
        if (an == null) an = analyze(lq, w, h, tq, true);
        // đường kẻ bảng: độ xám sau khi làm đậm (bảng LUT cũ), 0 = không phải đường kẻ
        final int LUT_SCALE = 1024, LUT_N = 2048;
        int[] lut = new int[LUT_N];
        float inv = 1f / (TONE_WP - TONE_BP);
        for (int i = 0; i < LUT_N; i++) {
            float v = i / (float) LUT_SCALE;
            float t = (v - TONE_BP) * inv;
            if (t <= 0f) lut[i] = 0;
            else if (t >= 1f) lut[i] = 255;
            else lut[i] = (int) (t * (float) Math.sqrt(t) * 255f + 0.5f);
        }
        byte[] ruleV = null;
        int k = an.k, aw = an.aw, ah = an.ah;
        if (an.rule != null || an.rule2 != null) {
            ruleV = new byte[n];
            float[] rowR = new float[w], rowG = new float[w], rowB = new float[w];
            for (int y = 0; y < h; y++) {
                int ay = y / k;
                if (ay >= ah) break;
                int off = y * w, roff = ay * aw;
                boolean rowRule = false;
                for (int x = 0; x < w && !rowRule; x++) {
                    int ax = x / k;
                    if (ax >= aw) break;
                    rowRule = (an.rule != null && an.rule[roff + ax] != 0) || (an.rule2 != null && an.rule2[roff + ax] != 0)
                            || an.ruleC[roff + ax] != 0;
                }
                if (!rowRule) continue;
                bg.row(y, rowR, rowG, rowB);
                for (int x = 0; x < w; x++) {
                    int ax = x / k;
                    if (ax >= aw) break;
                    int i = off + x;
                    int rk = ruleKind(lq, cls, w, h, x, y, roff + ax, an, tq);
                    if (rk == 0) {
                        // khúc nhạt của một đường kẻ thuộc lưới (bảng in mờ dần về một phía, ánh sáng không đều): không đủ
                        // đậm để làm đậm như đường kẻ, nhưng vẫn giữ theo tông Thần kỳ — không thành nét đứt. Chỉ trong dải
                        // quanh đường tâm: vệt nếp gấp nhạt dính vào đường kẻ (cùng thành phần liên thông) không được giữ theo
                        if (keep[i] != 2 && (lq[i] & 255) < WEAK_Q && (cls[i] & 1) == 0 && an.ruleC[roff + ax] != 0) keep[i] = 2;
                        continue;
                    }
                    int c = px[i];
                    float r = ((c >> 16) & 255) / rowR[x];
                    float g = ((c >> 8) & 255) / rowG[x];
                    float b = (c & 255) / rowB[x];
                    float lum = 0.299f * r + 0.587f * g + 0.114f * b;
                    float gn = rk == 2 ? an.ruleGain2 : an.ruleGain;
                    int v = lut[idx(1f - gn * (1f - lum), LUT_SCALE, LUT_N)];
                    ruleV[i] = (byte) (v == 255 ? 254 : v);
                    keep[i] = 2;
                }
            }
        }
        // ngoài mặt nạ giữ: giữ tông Thần kỳ (chữ in mờ đều, chữ bút chì — không có lõi nét nên không có vùng giữ — vẫn còn như
        // ở bộ lọc Thần kỳ); chỉ vết bẩn nhận ra được mới thành trắng
        int d = cleanBlock(w, h);
        int dbw = (w + d - 1) / d;
        float hcFull = an.hc > 0f ? an.hc * an.k : Math.max(w, h) / 90f;
        byte[][] sh = new byte[2][];
        byte[] dirt = dirtBlocks(lq, keep, w, h, d, hcFull, sh);
        if (dirt != null) {
            dropKnots(keep, dirt, ruleV, lq, cls, (mode >= 0 ? mode : KNOT_MODE_Q) + KNOT_OFFSET_Q, w, h, d, hcFull);
            unshade(px, sh);
        }
        sh = null;
        lq = null;
        cls = null;
        Enhancer.tonePro(px, w, h, bg, Enhancer.PRO_BP, Enhancer.PRO_WP, Enhancer.PRO_GAMMA);
        for (int y = 0; y < h; y++) {
            int off = y * w, boff = (y / d) * dbw;
            for (int x = 0; x < w; x++) {
                int i = off + x;
                if (keep[i] == 0) {
                    if (dirt != null && dirt[boff + x / d] != 0) px[i] = 0xFFFFFFFF;
                } else if (ruleV != null && ruleV[i] != 0) {
                    int v = ruleV[i] & 255, c = px[i];
                    // tối hơn trong hai cách (tông Thần kỳ / đường kẻ làm đậm), giữ màu nếu tông Thần kỳ đã tối hơn
                    if (v < (((c >> 16) & 255) * 299 + ((c >> 8) & 255) * 587 + (c & 255) * 114) / 1000) px[i] = 0xFF000000 | (v << 16) | (v << 8) | v;
                }
            }
        }
        Retouch.sharpen(px, w, h, Enhancer.PRO_SHARPEN);
        Retouch.cleanEdges(px, w, h);
    }

    /**
     * Vết bẩn ngoài mặt nạ giữ (bội số cỡ chữ). Xét các cụm điểm hơi tối ngoài mặt nạ giữ (thành phần liên thông của các ô có
     * điểm tối hơn LOOSE_Q, bỏ quầng mờ sát nét mực):
     * <ul>
     * <li>VẠCH: khúc vạch mảnh, thẳng (cả cụm, hoặc phần của cụm nằm trong một ô vuông cạnh DIRT_CELL: dài quá DIRT_LINE, độ
     * lệch chuẩn theo hướng hẹp không quá DIRT_THIN) là vệt nếp gấp / dòng kẻ in sẵn của giấy vở khi kéo dài theo đúng hướng
     * của nó — qua chữ, đường kẻ, các mẩu vạch khác, không đứt quãng giấy trắng quá DIRT_GAP — thì chạy tới MÉP ẢNH và ở quãng
     * cuối sát mép vẫn còn thấy chính vạch đó; hoặc khi nó dài quá DIRT_SKEW_LEN mà chéo so với hai trục của trang (xem
     * DIRT_SKEW). Gạch chân biểu mẫu, đường kẻ rời, nét gạch của chữ nằm theo dòng chữ và dừng giữa trang nên là nội dung
     * — kể cả khi có vệt nếp gấp cắt ngang qua. Đường kéo dài được khớp lại liên tục theo các điểm của vạch gặp trên đường
     * đi nên bám được vạch qua cả trang; dải quanh nó (rộng bằng vạch) thành vết bẩn ở những chỗ hai bên dải là giấy
     * trắng, nét mực hoặc vạch khác — mẩu vệt nếp gấp trong ô bảng, giữa các chữ, chỗ hai vệt cắt nhau; chỗ vạch đi qua một
     * cụm nhạt khác (chữ in mờ, chữ bút chì, gạch chân) thì để nguyên.</li>
     * <li>MẢNG: cụm trải rộng theo cả hai chiều quá DIRT_BIG (mạng vệt nếp gấp của giấy nhàu, bóng đổ, vân tay), dài quá
     * DIRT_LONG mà không thẳng mảnh (vệt nếp gấp cong), hoặc là dải chéo dài (DIRT_ELONG) là vết bẩn — trừ những phần của nó
     * mà khi bỏ các vạch đã nhận ra thì còn lại là cụm gọn cỡ chữ (chữ in mờ / chữ bút chì dính vào vệt nếp gấp) hoặc là
     * vạch mảnh nằm ngang / dọc không chạy tới mép (gạch chân nối liền với vệt nếp gấp — xem DIRT_KEEP_PCT).</li>
     * </ul>
     * Cụm gọn cỡ chữ / từ (không quá DIRT_LINE) luôn là nội dung: chữ cao ~1 cỡ chữ có độ lệch chuẩn theo chiều cao ~0,29 cỡ
     * chữ.
     */
    static final float DIRT_BIG = 5f, DIRT_LONG = 12f, DIRT_LINE = 1.6f, DIRT_THIN = 0.15f, DIRT_GAP = 1f, DIRT_CELL = 3f;
    /**
     * Khúc vạch mảnh dài quá DIRT_SKEW_LEN cỡ chữ mà CHÉO so với hai trục của trang (độ dốc theo trục chính lớn hơn
     * DIRT_SKEW ~ 10 độ) là vệt nếp gấp dù không chạy tới mép (vệt của giấy nhàu dừng ở chỗ giao với vệt khác): gạch chân,
     * đường kẻ, nét gạch của nội dung nằm ngang / dọc theo dòng chữ.
     */
    static final float DIRT_SKEW = 0.18f, DIRT_SKEW_LEN = 2.5f;
    /**
     * Dải chéo (như trên) không mảnh nhưng dài gấp >= 4 lần bề ngang (tỷ số trị riêng >= DIRT_ELONG) cũng là vệt nếp gấp —
     * vệt kèm bóng một phía; cụm chữ in mờ / chữ bút chì nằm theo dòng chữ nên không chéo.
     */
    static final double DIRT_ELONG = 16.0;
    /**
     * Nửa bề rộng dải vết bẩn quanh một vạch = DIRT_HALF lần độ lệch chuẩn theo hướng hẹp của khúc vạch (vạch rộng đều W có
     * độ lệch chuẩn W / căn 12), không nhỏ hơn dải dò; hai bên dải, trong DIRT_SIDE điểm ảnh, phải không còn điểm nhạt nào
     * khác (tối hơn WEAK_Q — còn thấy sau khi làm rõ) thì chỗ đó của dải mới thành vết bẩn.
     */
    static final double DIRT_HALF = 1.73;
    static final int DIRT_SIDE = 2;
    /**
     * Đường kéo dài của một vạch được khớp lại theo các điểm của vạch gặp trên đường đi, điểm cũ nhẹ dần (hệ số
     * 1 - 1 / (DIRT_MEM cỡ chữ) mỗi bước có điểm mới): bám được vệt nếp gấp hơi cong / gãy khúc ở chỗ giao với nếp khác.
     */
    static final double DIRT_MEM = 4.0;
    /**
     * Phần còn lại của một mảng (sau khi bỏ các vạch đã nhận ra) vẫn là nội dung khi ít nhất DIRT_KEEP_PCT % số ô của nó nằm
     * trong các ô vuông chứa một khúc vạch mảnh KHÔNG phải vệt nếp gấp (không chạy tới mép, không chéo): gạch chân biểu mẫu
     * / đường kẻ rời nối liền với vệt nếp gấp cắt qua nó (chỗ cắt không đủ đậm để thành "nút" tách hai bên), kể cả khi còn
     * hơi uốn lượn vì trang chưa nắn hết.
     */
    static final int DIRT_KEEP_PCT = 60;

    /**
     * Vết bẩn ngoài nội dung, trên lưới ô d x d (xem DIRT_*): thành phần liên thông (8 hướng) của các ô có điểm hơi tối (tối
     * hơn LOOSE_Q) nằm ngoài mặt nạ giữ (keep = 0). Trả về mảng ô (khác 0 = vết bẩn; 3 = nằm trên hai dải vết bẩn cắt nhau
     * — xem dropKnots), null nếu không có. Ghi bóng của các vệt nếp gấp vào sh ([0] vệt dọc, [1] vệt ngang, cấp phát khi có
     * vệt — xem SHADE_*).
     */
    static byte[] dirtBlocks(byte[] lq, byte[] keep, int w, int h, int d, float hcFull, byte[][] sh) {
        int bw = (w + d - 1) / d, bh = (h + d - 1) / d, nb = bw * bh;
        byte[] blk = new byte[nb];
        boolean any = false;
        for (int y = 0; y < h; y++) {
            int off = y * w, boff = (y / d) * bw;
            for (int x = 0; x < w; x++) {
                int i = off + x;
                if ((lq[i] & 255) >= LOOSE_Q || keep[i] != 0) continue;
                // viền mờ sát nét mực (quầng khử răng cưa quanh đường kẻ bảng, nét chữ) không tính: nó nối mẩu vệt nếp gấp
                // trong ô bảng với khung ô thành một cụm không còn dạng vạch
                if (halo(keep, w, h, x, y)) continue;
                blk[boff + x / d] = 1;
                any = true;
            }
        }
        if (!any) return null;
        // out: 1 = vết bẩn, 2 = nằm trên đường kéo dài của một vạch (chờ xét hai bên dải)
        byte[] out = new byte[nb];
        // hướng của dải vết bẩn đầu tiên phủ ô (xem dirCode); DIR_CROSS = ô nằm trên hai dải cắt nhau
        byte[] dirA = new byte[nb];
        byte[] seen = new byte[nb];
        int[] queue = new int[nb];
        double thin2 = (double) (DIRT_THIN * hcFull) * (double) (DIRT_THIN * hcFull);
        // khúc vạch mảnh chờ xét: ci = {ngang (1) / dọc (0), vị trí đầu + số ô của thành phần trong queue, ô vuông chứa khúc
        // (-1 = cả thành phần), đầu + cuối theo trục chính (điểm ảnh)}; cq = {n, Σx, Σy, Σx², Σy², Σxy} của các ô thuộc khúc,
        // toạ độ điểm ảnh NHÂN ĐÔI (tâm ô d x d là số nguyên). Các ô của mọi thành phần nằm nối tiếp nhau trong queue; các
        // khúc của cùng một thành phần nằm liền nhau.
        int nc = 0;
        int[] ci = new int[6 * 64];
        long[] cq = new long[6 * 64];
        // mảng: {vị trí đầu, số ô} trong queue
        int nbig = 0, maxBig = 0;
        int[] big = new int[4 * 16];
        int base = 0;
        // thống kê theo ô vuông cạnh cz (ô lưới) của thành phần đang xét
        int cz = Math.max(2, Math.round(DIRT_CELL * hcFull / d));
        int cgw = bw / cz + 1, cgh = bh / cz + 1, ncell = cgw * cgh;
        int[] stamp = new int[ncell], cn = new int[ncell], cx0 = new int[ncell], cx1 = new int[ncell], cy0 = new int[ncell],
                cy1 = new int[ncell], touched = new int[ncell], cmark = new int[ncell];
        long[] csx = new long[ncell], csy = new long[ncell], csxx = new long[ncell], csyy = new long[ncell], csxy = new long[ncell];
        int comp = 0;
        for (int start = 0; start < nb; start++) {
            if (blk[start] == 0 || seen[start] != 0) continue;
            comp++;
            int head = base, tail = base;
            queue[tail++] = start;
            seen[start] = 1;
            int minX = bw, maxX = -1, minY = bh, maxY = -1;
            long sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
            while (head < tail) {
                int i = queue[head++];
                int x = i % bw, y = i / bw;
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
                sx += x;
                sy += y;
                sxx += (long) x * x;
                syy += (long) y * y;
                sxy += (long) x * y;
                for (int dy = -1; dy <= 1; dy++) {
                    int yy = y + dy;
                    if (yy < 0 || yy >= bh) continue;
                    for (int dx = -1; dx <= 1; dx++) {
                        int xx = x + dx;
                        if (xx < 0 || xx >= bw) continue;
                        int j = yy * bw + xx;
                        if (blk[j] != 0 && seen[j] == 0) {
                            seen[j] = 1;
                            queue[tail++] = j;
                        }
                    }
                }
            }
            int first = base, cnt = tail - base;
            base = tail;
            int cw = (maxX - minX + 1) * d, ch = (maxY - minY + 1) * d;
            int ext = Math.max(cw, ch), nar = Math.min(cw, ch);
            if (ext <= DIRT_LINE * hcFull) continue;
            boolean isBig = nar > DIRT_BIG * hcFull;
            if (!isBig) {
                // cả thành phần là một vạch thẳng mảnh?
                double nq = cnt;
                double mx = sx / nq, my = sy / nq;
                double cxx = sxx / nq - mx * mx, cyy = syy / nq - my * my, cxy = sxy / nq - mx * my;
                double tr = cxx + cyy, det = cxx * cyy - cxy * cxy;
                double disc = Math.sqrt(Math.max(0.0, tr * tr * 0.25 - det));
                double l1 = tr * 0.5 + disc, l2 = Math.max(tr * 0.5 - disc, 0.0833);
                boolean horiz = cw >= ch;
                double den = horiz ? l1 - cyy : l1 - cxx;
                if (l2 * d * d <= thin2 && den > 1e-9) {
                    if (nc * 6 == ci.length) {
                        ci = java.util.Arrays.copyOf(ci, nc * 12);
                        cq = java.util.Arrays.copyOf(cq, nc * 12);
                    }
                    ci[nc * 6] = horiz ? 1 : 0;
                    ci[nc * 6 + 1] = first;
                    ci[nc * 6 + 2] = cnt;
                    ci[nc * 6 + 3] = -1;
                    ci[nc * 6 + 4] = (horiz ? minX : minY) * d;
                    ci[nc * 6 + 5] = Math.min((horiz ? w : h) - 1, (horiz ? maxX : maxY) * d + d - 1);
                    pieceSums(cq, nc * 6, d, cnt, sx, sy, sxx, syy, sxy);
                    nc++;
                    continue;
                }
                double sl = den > 1e-9 ? cxy / den : 0.0;
                isBig = ext > DIRT_LONG * hcFull
                        || ((sl > DIRT_SKEW || sl < -DIRT_SKEW) && ext > DIRT_SKEW_LEN * hcFull && l1 >= DIRT_ELONG * l2);
            }
            int bigAt = -1;
            if (isBig) {
                if (nbig * 4 == big.length) big = java.util.Arrays.copyOf(big, nbig * 8);
                big[nbig * 4] = first;
                big[nbig * 4 + 1] = cnt;
                big[nbig * 4 + 2] = nc;
                bigAt = nbig;
                nbig++;
                if (cnt > maxBig) maxBig = cnt;
            }
            // thành phần không thẳng mảnh (hai vệt nếp gấp cắt nhau, vệt dính mẩu khác, vệt dính chữ in mờ, mạng vệt của giấy
            // nhàu): xét từng khúc trong ô vuông cạnh cz
            int nt = 0;
            for (int q = first; q < tail; q++) {
                int i = queue[q];
                int x = i % bw, y = i / bw;
                int c = (y / cz) * cgw + x / cz;
                if (stamp[c] != comp) {
                    stamp[c] = comp;
                    cn[c] = 0;
                    csx[c] = 0;
                    csy[c] = 0;
                    csxx[c] = 0;
                    csyy[c] = 0;
                    csxy[c] = 0;
                    cx0[c] = x;
                    cx1[c] = x;
                    cy0[c] = y;
                    cy1[c] = y;
                    touched[nt++] = c;
                }
                cn[c]++;
                csx[c] += x;
                csy[c] += y;
                csxx[c] += (long) x * x;
                csyy[c] += (long) y * y;
                csxy[c] += (long) x * y;
                if (x < cx0[c]) cx0[c] = x;
                if (x > cx1[c]) cx1[c] = x;
                if (y < cy0[c]) cy0[c] = y;
                if (y > cy1[c]) cy1[c] = y;
            }
            boolean mark = false;
            for (int t = 0; t < nt; t++) {
                int c = touched[t];
                int pw = (cx1[c] - cx0[c] + 1) * d, ph = (cy1[c] - cy0[c] + 1) * d;
                if (Math.max(pw, ph) <= DIRT_LINE * hcFull) continue;
                double nq = cn[c];
                double mx = csx[c] / nq, my = csy[c] / nq;
                double cxx = csxx[c] / nq - mx * mx, cyy = csyy[c] / nq - my * my, cxy = csxy[c] / nq - mx * my;
                double tr = cxx + cyy, det = cxx * cyy - cxy * cxy;
                double disc = Math.sqrt(Math.max(0.0, tr * tr * 0.25 - det));
                double l1 = tr * 0.5 + disc, l2 = Math.max(tr * 0.5 - disc, 0.0833);
                boolean horiz = pw >= ph;
                double den = horiz ? l1 - cyy : l1 - cxx;
                if (den <= 1e-9) continue;
                if (l2 * d * d > thin2) {
                    // khúc không mảnh: dải chéo dài (vệt nếp gấp kèm bóng) là vết bẩn ngay
                    double sl = cxy / den;
                    if ((sl > DIRT_SKEW || sl < -DIRT_SKEW) && Math.max(pw, ph) > DIRT_SKEW_LEN * hcFull && l1 >= DIRT_ELONG * l2) {
                        cmark[c] = comp;
                        mark = true;
                    }
                    continue;
                }
                if (nc * 6 == ci.length) {
                    ci = java.util.Arrays.copyOf(ci, nc * 12);
                    cq = java.util.Arrays.copyOf(cq, nc * 12);
                }
                ci[nc * 6] = horiz ? 1 : 0;
                ci[nc * 6 + 1] = first;
                ci[nc * 6 + 2] = cnt;
                ci[nc * 6 + 3] = c;
                ci[nc * 6 + 4] = (horiz ? cx0[c] : cy0[c]) * d;
                ci[nc * 6 + 5] = Math.min((horiz ? w : h) - 1, (horiz ? cx1[c] : cy1[c]) * d + d - 1);
                pieceSums(cq, nc * 6, d, cn[c], csx[c], csy[c], csxx[c], csyy[c], csxy[c]);
                nc++;
            }
            if (bigAt >= 0) big[bigAt * 4 + 3] = nc;
            if (mark) {
                for (int q = first; q < tail; q++) {
                    int i = queue[q];
                    if (cmark[(i / bw / cz) * cgw + (i % bw) / cz] == comp) out[i] = 1;
                }
            }
        }
        // ---- vạch: khúc nào là vệt nếp gấp; dải quanh đường kéo dài của nó (tới chỗ còn thấy vạch cuối cùng) chờ xét
        int gap = Math.max(2, Math.round(DIRT_GAP * hcFull)), rad = Math.max(1, Math.round(DIRT_THIN * hcFull));
        int[] pathA = new int[Math.max(w, h)], pathB = new int[Math.max(w, h)];
        byte[] levA = new byte[Math.max(w, h)], levB = new byte[Math.max(w, h)];
        double[] lev = new double[2];
        boolean[] flag = new boolean[nc];
        double[] fit = new double[6], ln = new double[4];
        double decay = Math.max(0.0, 1.0 - 1.0 / (DIRT_MEM * hcFull));
        for (int c = 0; c < nc; c++) {
            boolean horiz = ci[c * 6] != 0;
            int lo = ci[c * 6 + 4], hi = ci[c * 6 + 5];
            for (int q = 0; q < 6; q++) fit[q] = cq[c * 6 + q];
            lineFit(fit, horiz, ln);
            double m = ln[2];
            int mr = Math.max(rad, (int) Math.floor(DIRT_HALF * Math.sqrt(ln[3]) * 0.5 + 0.5));
            pieceLevel(lq, keep, w, h, horiz, ln, lo, hi, rad, lev);
            double lev0 = lev[0], lev1 = lev[1];
            int ra = runOut(lq, keep, w, h, horiz, fit, ln, decay, lo - 1, -1, gap, rad, mr, pathA, levA, lev);
            for (int q = 0; q < 6; q++) fit[q] = cq[c * 6 + q];
            lineFit(fit, horiz, ln);
            lev[0] = lev0;
            lev[1] = lev1;
            int rb = runOut(lq, keep, w, h, horiz, fit, ln, decay, hi + 1, 1, gap, rad, mr, pathB, levB, lev);
            boolean skew = (m > DIRT_SKEW || m < -DIRT_SKEW) && hi - lo + 1 > DIRT_SKEW_LEN * hcFull;
            if (ra < 0 && rb < 0 && !skew) continue;
            flag[c] = true;
            markPath(out, w, h, d, bw, horiz, lo - 1, -1, ra >= 0 ? ra : -1 - ra, mr, pathA);
            markPath(out, w, h, d, bw, horiz, hi + 1, 1, rb >= 0 ? rb : -1 - rb, mr, pathB);
        }
        // mọi ô của chính các khúc vạch là vết bẩn (mỗi thành phần duyệt một lần)
        for (int c = 0; c < nc; ) {
            int first = ci[c * 6 + 1], cnt = ci[c * 6 + 2];
            boolean anyF = false, whole = false;
            comp++;
            int e = c;
            for (; e < nc && ci[e * 6 + 1] == first; e++) {
                if (!flag[e]) continue;
                anyF = true;
                if (ci[e * 6 + 3] < 0) whole = true;
                else cmark[ci[e * 6 + 3]] = comp;
            }
            if (anyF) {
                for (int q = first; q < first + cnt; q++) {
                    int i = queue[q];
                    if (whole || cmark[(i / bw / cz) * cgw + (i % bw) / cz] == comp) out[i] = 1;
                }
            }
            c = e;
        }
        // dải quanh đường kéo dài: thành vết bẩn ở chỗ hai bên dải không còn điểm nhạt nào khác ngoài các vạch; bóng của vệt
        // được ghi lại trên cả đường đi để chia khỏi ảnh (chỗ vệt chạy qua chữ)
        int[] line = new int[Math.max(w, h)];
        byte[] lineQ = new byte[Math.max(w, h)];
        for (int c = 0; c < nc; c++) {
            if (!flag[c]) continue;
            boolean horiz = ci[c * 6] != 0;
            int lo = ci[c * 6 + 4], hi = ci[c * 6 + 5];
            for (int q = 0; q < 6; q++) fit[q] = cq[c * 6 + q];
            lineFit(fit, horiz, ln);
            int mr = Math.max(rad, (int) Math.floor(DIRT_HALF * Math.sqrt(ln[3]) * 0.5 + 0.5));
            int code = dirCode(horiz, ln[2]);
            double l0 = ln[0], l1 = ln[1], l2 = ln[2];
            pieceLevel(lq, keep, w, h, horiz, ln, lo, hi, rad, lev);
            double lev0 = lev[0], lev1 = lev[1];
            int na = runOut(lq, keep, w, h, horiz, fit, ln, decay, lo - 1, -1, gap, rad, mr, pathA, levA, lev);
            if (na < 0) na = -1 - na;
            for (int q = 0; q < 6; q++) fit[q] = cq[c * 6 + q];
            lineFit(fit, horiz, ln);
            lev[0] = lev0;
            lev[1] = lev1;
            int nz = runOut(lq, keep, w, h, horiz, fit, ln, decay, hi + 1, 1, gap, rad, mr, pathB, levB, lev);
            if (nz < 0) nz = -1 - nz;
            // đường đi trọn vẹn của vệt (bước a0..a1 theo trục chính): chính khúc vạch + phần kéo dài về hai phía
            int a0 = lo - na, a1 = hi + nz, lim2 = horiz ? h : w;
            byte levQ = (byte) levelQ(lev0, lev1);
            for (int q = a0; q <= a1; q++) {
                if (q < lo) {
                    line[q] = pathA[lo - 1 - q];
                    lineQ[q] = levA[lo - 1 - q];
                } else if (q > hi) {
                    line[q] = pathB[q - hi - 1];
                    lineQ[q] = levB[q - hi - 1];
                } else {
                    line[q] = Math.max(0, Math.min(lim2 - 1, (int) Math.floor((l1 + l2 * (2.0 * q - l0)) * 0.5 + 0.5)));
                    lineQ[q] = levQ;
                }
            }
            centerLine(lq, w, h, horiz, a0, a1, line, lineQ, mr, Math.max(1, Math.round(SHADE_MID * hcFull)));
            confirmPath(lq, keep, out, dirA, code, w, h, d, bw, horiz, a0, lo - 1, mr, line);
            confirmPath(lq, keep, out, dirA, code, w, h, d, bw, horiz, hi + 1, a1, mr, line);
            int lay = horiz ? 1 : 0;
            if (sh[lay] == null) sh[lay] = new byte[w * h];
            // một vệt dài thường gồm nhiều khúc vạch: bóng của nó đã ghi theo khúc trước thì thôi
            int done = 0;
            for (int q = a0; q <= a1; q++) if (sh[lay][horiz ? line[q] * w + q : q * w + line[q]] != 0) done++;
            if (done * 100 >= SHADE_DONE_PCT * (a1 - a0 + 1)) continue;
            shadeLine(lq, keep, sh[lay], w, h, horiz, a0, a1, line, lineQ, mr, Math.max(1, Math.round(SHADE_LEN * hcFull)),
                    Math.round(SHADE_SPREAD * hcFull));
        }
        boolean found = false;
        for (int i = 0; i < nb; i++) {
            if (out[i] == 2) out[i] = 0;
            else if (out[i] != 0) found = true;
        }
        // ---- mảng: vết bẩn, trừ các cụm gọn cỡ chữ còn lại sau khi bỏ các ô vạch (chữ in mờ / bút chì dính vào vệt nếp gấp)
        if (nbig > 0) {
            int[] q2 = new int[maxBig];
            for (int g = 0; g < nbig; g++) {
                int first = big[g * 4], end = first + big[g * 4 + 1];
                // ô vuông chứa một khúc vạch mảnh không phải vệt nếp gấp (không chạy tới mép, không chéo)
                comp++;
                for (int e = big[g * 4 + 2]; e < big[g * 4 + 3]; e++) {
                    if (flag[e] || ci[e * 6 + 3] < 0) continue;
                    for (int q = 0; q < 6; q++) fit[q] = cq[e * 6 + q];
                    lineFit(fit, ci[e * 6] != 0, ln);
                    if (ln[2] <= DIRT_SKEW && ln[2] >= -DIRT_SKEW) cmark[ci[e * 6 + 3]] = comp;
                }
                for (int q = first; q < end; q++) seen[queue[q]] = 2;
                for (int q = first; q < end; q++) {
                    int s0 = queue[q];
                    if (seen[s0] != 2) continue;
                    seen[s0] = 1;
                    if (out[s0] != 0) continue;
                    int head = 0, tail = 0;
                    q2[tail++] = s0;
                    int minX = bw, maxX = -1, minY = bh, maxY = -1;
                    int good = 0;
                    while (head < tail) {
                        int i = q2[head++];
                        int x = i % bw, y = i / bw;
                        if (x < minX) minX = x;
                        if (x > maxX) maxX = x;
                        if (y < minY) minY = y;
                        if (y > maxY) maxY = y;
                        if (cmark[(y / cz) * cgw + x / cz] == comp) good++;
                        for (int dy = -1; dy <= 1; dy++) {
                            int yy = y + dy;
                            if (yy < 0 || yy >= bh) continue;
                            for (int dx = -1; dx <= 1; dx++) {
                                int xx = x + dx;
                                if (xx < 0 || xx >= bw) continue;
                                int j = yy * bw + xx;
                                if (seen[j] == 2 && out[j] == 0) {
                                    seen[j] = 1;
                                    q2[tail++] = j;
                                }
                            }
                        }
                    }
                    if (Math.max(maxX - minX + 1, maxY - minY + 1) * d <= DIRT_LINE * hcFull) continue;
                    if (good * 100 >= DIRT_KEEP_PCT * tail) continue;
                    found = true;
                    for (int t = 0; t < tail; t++) out[q2[t]] = 1;
                }
            }
        }
        if (!found) return null;
        // ô nằm trên hai dải cắt nhau: mức 3 (xem dropKnots)
        for (int i = 0; i < nb; i++) if (dirA[i] == DIR_CROSS && out[i] != 0) out[i] = 3;
        return out;
    }

    /**
     * BÓNG của vệt nếp gấp. Chỗ vệt chạy qua nội dung — vùng quanh chữ (mặt nạ mức 1) và mẩu vệt đậm mà bước làm sạch giữ nhầm
     * như nét chữ (mức 2: gạch ngang trong ô bảng, đoạn vệt nối các chữ của một từ) — không tô trắng dải của vệt được vì mất
     * nét chữ; để nguyên thì dòng chữ nằm trên nếp gấp trông như bị gạch bỏ. Bóng làm giấy và mực trên đó tối đi cùng một tỉ
     * lệ, nên CHIA ảnh cho độ sáng của giấy dọc theo vệt thì vệt mất mà nét mực còn nguyên. Độ sáng đó đo trên chính vệt: mặt
     * cắt của vệt ở từng bước của đường đi (section: tối ngang vệt, lệch không quá SHADE_Q), đường đi kéo về đúng giữa vệt
     * (centerLine: trung bình trên +-SHADE_MID cỡ chữ), rồi độ sáng theo khoảng cách tới giữa vệt (shadeLine: trung bình trên
     * +-SHADE_LEN cỡ chữ, lấy mức tối nhất trong +-SHADE_SPREAD cỡ chữ vì đường đi có thể lệch chút ít; bóng nhạt hơn
     * SHADE_MAX_Q coi như không có). Hai vệt cắt nhau (một dọc, một ngang) thì nhân hai bóng. Vệt đã có bóng trên
     * SHADE_DONE_PCT % đường đi (theo khúc vạch khác của nó) thì không đo lại.
     */
    static final int SHADE_Q = 26, SHADE_MAX_Q = 250, SHADE_DONE_PCT = 98;
    static final float SHADE_MID = 0.75f, SHADE_LEN = 2f, SHADE_SPREAD = 0.03f;

    /** Chia bóng của các vệt nếp gấp (sh: lớp vệt dọc, lớp vệt ngang; null / 0 = không có bóng) khỏi ảnh. */
    static void unshade(int[] px, byte[][] sh) {
        byte[] v = sh[0], z = sh[1];
        if (v == null && z == null) return;
        for (int i = 0; i < px.length; i++) {
            int qv = v != null ? v[i] & 255 : 0, qz = z != null ? z[i] & 255 : 0;
            if (qv == 0 && qz == 0) continue;
            int q = qv == 0 ? qz * 255 : qz == 0 ? qv * 255 : qv * qz;
            int c = px[i];
            int r = Math.min(255, ((c >> 16) & 255) * 65025 / q), g = Math.min(255, ((c >> 8) & 255) * 65025 / q);
            int b = Math.min(255, (c & 255) * 65025 / q);
            px[i] = 0xFF000000 | (r << 16) | (g << 8) | b;
        }
    }

    /**
     * Mặt cắt của vạch có độ đậm lv tại bước a, tìm trong +-r quanh b (gần b nhất): đoạn điểm liền nhau tối hơn lv + SHADE_Q, hẹp
     * (không quá 2 * r + 1 điểm), hai đầu là điểm sáng hơn và không điểm nào tối hơn lv - SHADE_Q (nét mực). Trả về
     * đầu << 16 | cuối; -1 = không thấy.
     */
    static int section(byte[] lq, int w, int h, boolean horiz, int a, int b, int r, int lv) {
        if (lv == 0) return -1;
        int lim2 = horiz ? h : w, step = horiz ? w : 1, at = horiz ? a : a * w;
        int qa = lv - SHADE_Q, qb = Math.min(LOOSE_Q - 1, lv + SHADE_Q);
        for (int t = 0; t <= 2 * r; t++) {
            int bb = b + ((t & 1) != 0 ? (t + 1) / 2 : -(t / 2));
            if (bb < 1 || bb > lim2 - 2 || (lq[at + bb * step] & 255) > qb) continue;
            int e0 = bb, e1 = bb;
            while (e0 > 1 && e1 - e0 <= 2 * r && (lq[at + (e0 - 1) * step] & 255) <= qb) e0--;
            while (e1 < lim2 - 2 && e1 - e0 <= 2 * r && (lq[at + (e1 + 1) * step] & 255) <= qb) e1++;
            boolean ok = e1 - e0 <= 2 * r;
            for (int q = e0; q <= e1 && ok; q++) ok = (lq[at + q * step] & 255) >= qa;
            if (ok) return (e0 << 16) | e1;
        }
        return -1;
    }

    /**
     * Kéo đường đi line (bước a0..a1) về đúng giữa vệt: độ lệch của tâm mặt cắt (section trong +-2 * mr) trung bình trên +-m bước;
     * quãng không thấy mặt cắt nào (vệt đi qua nét chữ) nội suy giữa hai đầu.
     */
    static void centerLine(byte[] lq, int w, int h, boolean horiz, int a0, int a1, int[] line, byte[] lineQ, int mr, int m) {
        int n = a1 - a0 + 1, lim2 = horiz ? h : w;
        int[] s = new int[n + 1], c = new int[n + 1];
        for (int k = 0; k < n; k++) {
            int b = line[a0 + k];
            int e = section(lq, w, h, horiz, a0 + k, b, 2 * mr, lineQ[a0 + k] & 255);
            s[k + 1] = s[k] + (e >= 0 ? (e >>> 16) + (e & 65535) - 2 * b : 0);
            c[k + 1] = c[k] + (e >= 0 ? 1 : 0);
        }
        if (c[n] == 0) return;
        int need = Math.max(1, m / 4), last = -1;
        double off = 0.0;
        double[] o = new double[n];
        for (int k = 0; k < n; k++) {
            int u = Math.max(0, k - m), v = Math.min(n - 1, k + m), cnt = c[v + 1] - c[u];
            if (cnt < need) continue;
            double x = (s[v + 1] - s[u]) * 0.5 / cnt;
            for (int q = last + 1; q < k; q++) o[q] = last < 0 ? x : off + (x - off) * (q - last) / (k - last);
            o[k] = x;
            off = x;
            last = k;
        }
        if (last < 0) return;
        for (int q = last + 1; q < n; q++) o[q] = off;
        for (int k = 0; k < n; k++) line[a0 + k] = Math.max(0, Math.min(lim2 - 1, line[a0 + k] + (int) Math.floor(o[k] + 0.5)));
    }

    /**
     * Bóng của vệt nếp gấp dọc đường đi line (bước a0..a1, độ đậm lineQ): độ sáng của giấy theo khoảng cách tới giữa vệt, trung
     * bình trên +-m bước của các điểm không phải nét mực (điểm thuộc mặt cắt của vệt; điểm ngoài nét mực của mặt nạ giữ và
     * không sát nó), lấy mức tối nhất trong +-e điểm ảnh (đường đi lệch chút ít). Ghi vào sh mức tối hơn của các vệt chồng nhau.
     */
    static void shadeLine(byte[] lq, byte[] keep, byte[] sh, int w, int h, boolean horiz, int a0, int a1, int[] line, byte[] lineQ,
                          int mr, int m, int e) {
        int n = a1 - a0 + 1, lim2 = horiz ? h : w, r = 2 * mr + DIRT_SIDE, nt = 2 * r + 1;
        int[] sec = new int[n], s = new int[n + 1], c = new int[n + 1];
        for (int k = 0; k < n; k++) sec[k] = section(lq, w, h, horiz, a0 + k, line[a0 + k], mr, lineQ[a0 + k] & 255);
        byte[] prof = new byte[nt * n];
        int need = Math.max(1, m / 4);
        for (int t = 0; t < nt; t++) {
            for (int k = 0; k < n; k++) {
                int a = a0 + k, b = line[a] + t - r, q = 0;
                boolean ok = false;
                if (b >= 0 && b < lim2) {
                    int x = horiz ? a : b, y = horiz ? b : a, i = y * w + x;
                    q = lq[i] & 255;
                    ok = sec[k] >= 0 && b >= (sec[k] >>> 16) && b <= (sec[k] & 65535)
                            || keep[i] != 2 && q >= (lineQ[a] & 255) - SHADE_Q && (q >= LOOSE_Q || !halo(keep, w, h, x, y));
                }
                s[k + 1] = s[k] + (ok ? q : 0);
                c[k + 1] = c[k] + (ok ? 1 : 0);
            }
            for (int k = 0; k < n; k++) {
                int u = Math.max(0, k - m), v = Math.min(n - 1, k + m), cnt = c[v + 1] - c[u], sum = s[v + 1] - s[u];
                if (cnt < need) {
                    cnt = c[n];
                    sum = s[n];
                }
                prof[k * nt + t] = (byte) (cnt > 0 ? (2 * sum + cnt) / (2 * cnt) : 255);
            }
        }
        for (int k = 0; k < n; k++) {
            int a = a0 + k;
            for (int t = 0; t < nt; t++) {
                int b = line[a] + t - r;
                if (b < 0 || b >= lim2) continue;
                int q = 255;
                for (int u = Math.max(0, t - e); u <= Math.min(nt - 1, t + e); u++) q = Math.min(q, prof[k * nt + u] & 255);
                if (q >= SHADE_MAX_Q) continue;
                int i = horiz ? b * w + a : a * w + b, o = sh[i] & 255;
                if (o == 0 || q < o) sh[i] = (byte) Math.max(1, q);
            }
        }
    }

    /**
     * "Nút" vệt nếp gấp: chỗ hai vệt cắt nhau tối gấp đôi nên qua ngưỡng lõi nét — bước làm sạch giữ nó như một cụm chữ nhỏ
     * (kèm vùng quanh chữ), còn lại thành đốm hình chữ X trên trang nhàu. Cụm điểm mặt nạ giữ mức 2 (liên thông 8 hướng) là
     * nút khi đủ mọi điều kiện:
     * <ul>
     * <li>gọn (khung không quá KNOT_MAX cỡ chữ), không có mực màu / điểm đường kẻ bảng;</li>
     * <li>có điểm nằm trên hai dải vết bẩn cắt nhau (ô mức 3 của dirtBlocks) và ít nhất KNOT_COVER % số điểm nằm trong ô
     * vết bẩn — chữ thật bị một vệt cắt ngang chỉ có một dải đi qua và phần lớn nét nằm ngoài dải; dấu chấm / dấu thanh nằm
     * trọn trong MỘT dải cũng không tính;</li>
     * <li>nhạt hơn hẳn mực của trang: điểm tối nhất không tối hơn knotQ = độ đậm phổ biến của tâm nét chữ (inkMode; trang
     * không đủ chữ: KNOT_MODE_Q) + KNOT_OFFSET_Q — chữ số / chữ cái có nét trùng hướng hai vệt ("7", "H") tối hơn nhiều;</li>
     * <li>đứng riêng: trong phạm vi vùng quanh chữ (ZONE_X / ZONE_Y) quanh khung của cụm không có nội dung nào khác — nét mực
     * của mặt nạ giữ (trừ đường kẻ bảng) hay quá KNOT_STRAY điểm nhạt không thuộc ô vết bẩn (chữ in mờ, dấu thanh nhạt): nút
     * nằm sát chữ được để nguyên như trước.</li>
     * </ul>
     * Nút bị bỏ khỏi mặt nạ giữ, các ô của nó (và viền 2 điểm ảnh) thành vết bẩn, vùng quanh chữ (mức 1) trong phạm vi đó mất
     * hiệu lực (điểm trong ô vết bẩn — các nhánh của hai vệt — thành trắng).
     */
    static final float KNOT_MAX = 3f;
    static final int KNOT_COVER = 80;
    static final int KNOT_MODE_Q = 64, KNOT_OFFSET_Q = 40;
    static final int KNOT_STRAY = 3;

    static void dropKnots(byte[] keep, byte[] dirt, byte[] ruleV, byte[] lq, byte[] cls, int knotQ, int w, int h, int d, float hcFull) {
        int bw = (w + d - 1) / d;
        int maxDim = Math.max(3, Math.round(KNOT_MAX * hcFull));
        int zx = Math.round(ZONE_X * hcFull) + d + 1, zy = Math.round(ZONE_Y * hcFull) + d + 1;
        // seen: 1 = thuộc cụm đã xét và không phải nút, 2 = nút đã bỏ, 3 = cụm đang xét
        byte[] seen = null;
        int[] queue = null;
        for (int y = 0; y < h; y++) {
            int off = y * w, boff = (y / d) * bw;
            for (int x = 0; x < w; x++) {
                int s = off + x;
                if (keep[s] != 2 || dirt[boff + x / d] != 3) continue;
                if (seen == null) {
                    seen = new byte[w * h];
                    queue = new int[maxDim * maxDim + 1];
                }
                if (seen[s] != 0) continue;
                int head = 0, tail = 0, cov = 0, minQ = 255;
                queue[tail++] = s;
                seen[s] = 3;
                int x0 = x, x1 = x, y0 = y, y1 = y;
                boolean bad = false;
                while (head < tail && !bad) {
                    int i = queue[head++];
                    int cx = i % w, cy = i / w;
                    if ((ruleV != null && ruleV[i] != 0) || (cls[i] & 1) != 0) {
                        bad = true;
                        break;
                    }
                    if (dirt[(cy / d) * bw + cx / d] != 0) cov++;
                    if ((lq[i] & 255) < minQ) minQ = lq[i] & 255;
                    for (int dy = -1; dy <= 1 && !bad; dy++) {
                        int yy = cy + dy;
                        if (yy < 0 || yy >= h) continue;
                        for (int dx = -1; dx <= 1; dx++) {
                            int xx = cx + dx;
                            if (xx < 0 || xx >= w) continue;
                            int j = yy * w + xx;
                            if (keep[j] != 2 || seen[j] == 3) continue;
                            // dính vào cụm đã bị loại (cụm lớn duyệt dở) hoặc vượt khung: không phải nút
                            if (xx < x0) x0 = xx;
                            if (xx > x1) x1 = xx;
                            if (yy < y0) y0 = yy;
                            if (yy > y1) y1 = yy;
                            if (seen[j] != 0 || x1 - x0 + 1 > maxDim || y1 - y0 + 1 > maxDim) {
                                bad = true;
                                break;
                            }
                            seen[j] = 3;
                            queue[tail++] = j;
                        }
                    }
                }
                // đứng riêng: quanh khung của cụm (phạm vi vùng quanh chữ) không có nội dung nào khác — nét mực của mặt nạ giữ
                // (trừ đường kẻ bảng), hay quá KNOT_STRAY điểm nhạt không thuộc ô vết bẩn (chữ in mờ, dấu thanh nhạt)
                boolean lone = true;
                int faintN = 0;
                if (!bad) {
                    int ya = Math.max(0, y0 - zy), yb = Math.min(h - 1, y1 + zy);
                    int xa = Math.max(0, x0 - zx), xb = Math.min(w - 1, x1 + zx);
                    for (int yy = ya; yy <= yb && lone; yy++) {
                        int o2 = yy * w, b2 = (yy / d) * bw;
                        for (int xx = xa; xx <= xb; xx++) {
                            int j = o2 + xx;
                            if (seen[j] == 3) continue;
                            if (keep[j] == 2) {
                                if (ruleV == null || ruleV[j] == 0) {
                                    lone = false;
                                    break;
                                }
                            } else if ((lq[j] & 255) < WEAK_Q && dirt[b2 + xx / d] == 0 && ++faintN > KNOT_STRAY) {
                                lone = false;
                                break;
                            }
                        }
                    }
                }
                if (bad || !lone || cov * 100 < KNOT_COVER * tail || minQ < knotQ) {
                    for (int q = 0; q < tail; q++) seen[queue[q]] = 1;
                    continue;
                }
                for (int q = 0; q < tail; q++) {
                    int i = queue[q];
                    keep[i] = 0;
                    seen[i] = 2;
                    int cx = i % w, cy = i / w;
                    int by0 = Math.max(0, cy - 2) / d, by1 = Math.min(h - 1, cy + 2) / d;
                    int bx0 = Math.max(0, cx - 2) / d, bx1 = Math.min(w - 1, cx + 2) / d;
                    for (int by = by0; by <= by1; by++) {
                        for (int bx = bx0; bx <= bx1; bx++) {
                            if (dirt[by * bw + bx] == 0) dirt[by * bw + bx] = 1;
                        }
                    }
                }
                int ya = Math.max(0, y0 - zy), yb = Math.min(h - 1, y1 + zy);
                int xa = Math.max(0, x0 - zx), xb = Math.min(w - 1, x1 + zx);
                for (int yy = ya; yy <= yb; yy++) {
                    for (int xx = xa; xx <= xb; xx++) {
                        if (keep[yy * w + xx] == 1) keep[yy * w + xx] = 0;
                    }
                }
            }
        }
    }

    /** Điểm (x, y) nằm sát (8 hướng, kể cả chính nó) một điểm thuộc nét mực của mặt nạ giữ (mức 2). */
    static boolean halo(byte[] keep, int w, int h, int x, int y) {
        for (int dy = -1; dy <= 1; dy++) {
            int yy = y + dy;
            if (yy < 0 || yy >= h) continue;
            for (int dx = -1; dx <= 1; dx++) {
                int xx = x + dx;
                if (xx >= 0 && xx < w && keep[yy * w + xx] == 2) return true;
            }
        }
        return false;
    }

    /**
     * Ghi vào cq[o..o+5] các tổng {n, Σx, Σy, Σx², Σy², Σxy} theo toạ độ điểm ảnh nhân đôi của n ô d x d có tổng toạ độ ô
     * (sx, sy, sxx, syy, sxy): tâm ô (x, y) là điểm (2 * x * d + d - 1, 2 * y * d + d - 1).
     */
    static void pieceSums(long[] cq, int o, int d, long n, long sx, long sy, long sxx, long syy, long sxy) {
        long a = 2L * d, b = d - 1;
        cq[o] = n;
        cq[o + 1] = a * sx + b * n;
        cq[o + 2] = a * sy + b * n;
        cq[o + 3] = a * a * sxx + 2 * a * b * sx + b * b * n;
        cq[o + 4] = a * a * syy + 2 * a * b * sy + b * b * n;
        cq[o + 5] = a * a * sxy + a * b * (sx + sy) + b * b * n;
    }

    /**
     * Đường thẳng (trục chính) của tập điểm có các tổng fit = {n, Σx, Σy, Σx², Σy², Σxy} (toạ độ điểm ảnh nhân đôi): ln =
     * {tâm theo trục chính, tâm theo trục phụ (nhân đôi), độ dốc theo trục chính, phương sai theo hướng hẹp (nhân bốn)}.
     * Độ dốc giữ giá trị cũ khi tập điểm không xác định được hướng.
     */
    static void lineFit(double[] fit, boolean horiz, double[] ln) {
        double nq = fit[0];
        double mx = fit[1] / nq, my = fit[2] / nq;
        double cxx = fit[3] / nq - mx * mx, cyy = fit[4] / nq - my * my, cxy = fit[5] / nq - mx * my;
        double tr = cxx + cyy, det = cxx * cyy - cxy * cxy;
        double disc = Math.sqrt(Math.max(0.0, tr * tr * 0.25 - det));
        double l1 = tr * 0.5 + disc;
        double den = horiz ? l1 - cyy : l1 - cxx;
        ln[0] = horiz ? mx : my;
        ln[1] = horiz ? my : mx;
        if (den > 1e-9) ln[2] = cxy / den;
        ln[3] = Math.max(tr * 0.5 - disc, 0.0);
    }

    /**
     * Kéo dài một khúc vạch mảnh (ngang: horiz; fit / ln: các tổng và đường thẳng của khúc — xem lineFit) từ vị trí from theo
     * chiều dir (+1 / -1) dọc trục chính: tại mỗi bước xét dải +-rad quanh đường thẳng; path ghi toạ độ theo trục phụ của
     * từng bước. Điểm hơi tối ngoài mặt nạ giữ (không sát nét mực) gặp trong dải là điểm của chính vạch: được cộng vào fit
     * (các tổng cũ nhân decay) và đường thẳng được khớp lại, nên đường đi bám theo vạch dù khúc ban đầu ngắn. Trả về số bước
     * đã đi (>= 0) nếu vạch chạy tới mép ảnh mà trong 2 * gap bước cuối còn thấy điểm của vạch; nếu gặp quãng giấy trắng
     * (không điểm nào tối hơn LOOSE_Q trong dải — nét mực cũng tính là còn dấu vết) dài quá gap, hoặc tới mép mà quãng
     * cuối chỉ có nét mực (nhãn chữ đứng trước gạch chân, sát mép ảnh), thì trả về -1 - (số bước tới chỗ còn thấy điểm
     * của vạch cuối cùng). lev = {tổng, số} độ đậm của vạch (điểm tối nhất của vạch ở mỗi bước, nhẹ dần như fit), pathQ ghi độ
     * đậm đó ở từng bước. Mặt cắt của vạch (section, hẹp không quá 2 * mr + 1 điểm) trong nội dung — vệt nếp gấp cắt qua cả đoạn
     * văn chỉ còn thấy giữa các dòng chữ, hay bị bước làm sạch giữ nhầm như nét chữ — cũng dùng để khớp lại đường đi, nhưng
     * không tính là "còn thấy vạch" khi xét vạch chạy tới mép ảnh.
     */
    static int runOut(byte[] lq, byte[] keep, int w, int h, boolean horiz, double[] fit, double[] ln, double decay, int from,
                      int dir, int gap, int rad, int mr, int[] path, byte[] pathQ, double[] lev) {
        int lim = horiz ? w : h, lim2 = horiz ? h : w;
        int n = 0, blank = 0, last = 0;
        for (int a = from; a >= 0 && a < lim; a += dir) {
            int b = (int) Math.floor((ln[1] + ln[2] * (2.0 * a - ln[0])) * 0.5 + 0.5);
            if (b < 0 || b >= lim2) break;
            path[n++] = b;
            boolean ev = false, add = false, out = false;
            int mq = 255;
            int sec = section(lq, w, h, horiz, a, b, mr, levelQ(lev[0], lev[1]));
            int c0 = sec >= 0 ? sec >>> 16 : b, c1 = sec >= 0 ? sec & 65535 : b - 1;
            int ta = Math.min(-rad, c0 - b), tz = Math.max(rad, c1 - b);
            for (int t = ta; t <= tz; t++) {
                int bb = b + t;
                if (bb < 0 || bb >= lim2) continue;
                int x = horiz ? a : bb, y = horiz ? bb : a;
                int i = y * w + x;
                int qi = lq[i] & 255;
                if (qi >= LOOSE_Q) continue;
                if (t >= -rad && t <= rad) ev = true;
                boolean cut = bb >= c0 && bb <= c1;
                if (!cut && (keep[i] != 0 || t < -rad || t > rad || halo(keep, w, h, x, y))) continue;
                if (keep[i] == 0) out = true;
                if (!add) {
                    add = true;
                    for (int q = 0; q < 6; q++) fit[q] *= decay;
                }
                if (qi < mq) mq = qi;
                double px = 2.0 * x, py = 2.0 * y;
                fit[0] += 1.0;
                fit[1] += px;
                fit[2] += py;
                fit[3] += px * px;
                fit[4] += py * py;
                fit[5] += px * py;
            }
            if (ev) {
                blank = 0;
                if (out) last = n;
                if (add) lineFit(fit, horiz, ln);
            } else if (++blank > gap) {
                return -1 - last;
            }
            if (add) {
                lev[0] = lev[0] * decay + mq;
                lev[1] = lev[1] * decay + 1.0;
            }
            pathQ[n - 1] = (byte) levelQ(lev[0], lev[1]);
        }
        return n - last <= 2 * gap ? n : -1 - last;
    }

    /** Độ đậm trung bình của vạch (1..255) từ {tổng, số}; 0 = chưa đo được. */
    static int levelQ(double sum, double cnt) {
        return cnt <= 0.0 ? 0 : Math.max(1, Math.min(255, (int) Math.floor(sum / cnt + 0.5)));
    }

    /** Độ đậm của khúc vạch lo..hi (theo trục chính, đường thẳng ln): lev = {tổng, số} điểm tối nhất trong dải ở mỗi bước. */
    static void pieceLevel(byte[] lq, byte[] keep, int w, int h, boolean horiz, double[] ln, int lo, int hi, int rad, double[] lev) {
        int lim2 = horiz ? h : w;
        lev[0] = 0.0;
        lev[1] = 0.0;
        for (int a = lo; a <= hi; a++) {
            int b = (int) Math.floor((ln[1] + ln[2] * (2.0 * a - ln[0])) * 0.5 + 0.5);
            int mq = 255;
            for (int t = -rad; t <= rad; t++) {
                int bb = b + t;
                if (bb < 0 || bb >= lim2) continue;
                int x = horiz ? a : bb, y = horiz ? bb : a;
                int i = y * w + x;
                int q = lq[i] & 255;
                if (q < LOOSE_Q && q < mq && keep[i] == 0 && !halo(keep, w, h, x, y)) mq = q;
            }
            if (mq < 255) {
                lev[0] += mq;
                lev[1] += 1.0;
            }
        }
    }

    /** Đánh dấu "chờ xét" (2) các ô chưa là vết bẩn dọc n bước đầu của một đường runOut (dải +-rad quanh path). */
    static void markPath(byte[] dirt, int w, int h, int d, int bw, boolean horiz, int from, int dir, int n, int rad, int[] path) {
        for (int k = 0; k < n; k++) {
            int a = from + dir * k, b = path[k];
            for (int t = -rad; t <= rad; t++) {
                int bb = b + t;
                if (bb < 0 || bb >= (horiz ? h : w)) continue;
                int c = horiz ? (bb / d) * bw + a / d : (a / d) * bw + bb / d;
                if (dirt[c] == 0) dirt[c] = 2;
            }
        }
    }

    /**
     * Các bước from..to của đường đi line: dải +-rad quanh đường đi thành vết bẩn (1) ở những bước mà hai bên dải, trong
     * DIRT_SIDE điểm ảnh, không có điểm nhạt nào khác — điểm tối hơn WEAK_Q ngoài mặt nạ giữ, không sát nét mực, không thuộc
     * ô vết bẩn / ô nằm trên đường kéo dài của một vạch (dirt khác 0): chỗ vạch đi qua chữ in mờ, gạch chân... để nguyên.
     */
    static void confirmPath(byte[] lq, byte[] keep, byte[] dirt, byte[] dirA, int code, int w, int h, int d, int bw, boolean horiz,
                            int from, int to, int rad, int[] line) {
        int lim2 = horiz ? h : w;
        for (int a = from; a <= to; a++) {
            int b = line[a];
            boolean clear = true;
            for (int s = rad + 1; s <= rad + DIRT_SIDE && clear; s++) {
                for (int sg = -1; sg <= 1; sg += 2) {
                    int bb = b + sg * s;
                    if (bb < 0 || bb >= lim2) continue;
                    int x = horiz ? a : bb, y = horiz ? bb : a;
                    int i = y * w + x;
                    if ((lq[i] & 255) < WEAK_Q && keep[i] == 0 && dirt[(y / d) * bw + x / d] == 0 && !halo(keep, w, h, x, y)) {
                        clear = false;
                        break;
                    }
                }
            }
            if (!clear) continue;
            for (int t = -rad; t <= rad; t++) {
                int bb = b + t;
                if (bb < 0 || bb >= lim2) continue;
                int c = horiz ? (bb / d) * bw + a / d : (a / d) * bw + bb / d;
                dirt[c] = 1;
                if (dirA[c] == 0) dirA[c] = (byte) code;
                else if (dirA[c] != code && dirA[c] != DIR_CROSS && dirCross(dirA[c], code)) dirA[c] = DIR_CROSS;
            }
        }
    }

    /** Mã hướng của một vạch (1..66): ngang (1..33) / dọc (34..66) + độ dốc theo trục chính lượng tử 1/8, cắt ở +-2. */
    static final int DIR_CROSS = 100;

    static int dirCode(boolean horiz, double m) {
        int k = (int) Math.floor(m * 8.0 + 0.5);
        if (k < -16) k = -16;
        if (k > 16) k = 16;
        return (horiz ? 1 : 34) + k + 16;
    }

    /** Hai vạch có mã hướng a, b cắt nhau (lệch hướng quá ~20 độ: sin² > 0,117)? */
    static boolean dirCross(int a, int b) {
        int ka = (a <= 33 ? a - 1 : a - 34) - 16, kb = (b <= 33 ? b - 1 : b - 34) - 16;
        int ax = a <= 33 ? 8 : ka, ay = a <= 33 ? ka : 8;
        int bx = b <= 33 ? 8 : kb, by = b <= 33 ? kb : 8;
        int cr = ax * by - ay * bx;
        return cr * cr * 1000 > 117 * (ax * ax + ay * ay) * (bx * bx + by * by);
    }

    /** Cạnh ô (điểm ảnh) của các mặt nạ khối trong bước làm sạch. */
    static int cleanBlock(int w, int h) {
        return Math.max(1, Math.round(Math.max(w, h) / 1750f));
    }

    // ================================================================== làm sạch

    /** Độ sáng chuẩn hoá theo nền (lq, 0..255) + cờ màu (cls: bit 0 lõi mực màu, bit 1 hơi có màu). */
    static void normalize(int[] px, int w, int h, Enhancer.Bg bg, byte[] lq, byte[] cls) {
        float[] rowR = new float[w], rowG = new float[w], rowB = new float[w];
        for (int y = 0; y < h; y++) {
            bg.row(y, rowR, rowG, rowB);
            int off = y * w;
            for (int x = 0; x < w; x++) {
                int c = px[off + x];
                float r = ((c >> 16) & 255) / rowR[x];
                float g = ((c >> 8) & 255) / rowG[x];
                float b = (c & 255) / rowB[x];
                float lum = 0.299f * r + 0.587f * g + 0.114f * b;
                float mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
                float mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
                float ch = mx - mn;
                int q = (int) (lum * 255f + 0.5f);
                if (q > 255) q = 255;
                lq[off + x] = (byte) q;
                int f = 0;
                if (ch >= SEED_CHROMA && q < WEAK_Q) f |= 1;
                if (ch >= WEAK_CHROMA) f |= 2;
                cls[off + x] = (byte) f;
            }
        }
    }

    /**
     * Chỉ giữ nét mực: "lõi" nét và các điểm hơi tối lan tới được từ lõi trong phạm vi cỡ chữ; mọi thứ khác — bóng mờ,
     * vệt nếp gấp, mặt giấy nhàu, vân tay, sạn giấy — thành trắng. Lõi = tối hẳn so với nền giấy, mực màu, hoặc hơi tối
     * nhưng thuộc cụm gọn cỡ chữ (vệt nếp gấp dài không tính). Điểm trên đường kẻ bảng đã nhận dạng (an.rule) luôn được
     * giữ (bảng kẻ nhạt được làm đậm). Ngưỡng tự chỉnh theo độ đậm chữ của trang. cls được dùng làm cờ: bit 2 lõi, bit 3
     * đường kẻ bảng (bit 5: thuộc mặt nạ lỏng), bit 4 được giữ.
     */
    static void clean(int[] px, int w, int h, Enhancer.Bg bg, byte[] lq, byte[] cls, int tq, int dq, Analysis an) {
        clean(px, w, h, bg, lq, cls, tq, dq, an, null);
    }

    /**
     * txt (khác null, cỡ bằng lưới ô d x d của bước làm sạch — xem cleanBlock): đánh dấu các ô có lõi nét chữ (cụm gọn cỡ
     * chữ, không phải đường kẻ bảng / mực màu).
     */
    static void clean(int[] px, int w, int h, Enhancer.Bg bg, byte[] lq, byte[] cls, int tq, int dq, Analysis an, byte[] txt) {
        int n = w * h;
        int L = Math.max(w, h);
        int d = cleanBlock(w, h);
        int bw = (w + d - 1) / d;
        int bh = (h + d - 1) / d, nb = bw * bh;
        // giới hạn lan từ lõi qua điểm hơi tối (ô d x d): ~0,3 cỡ chữ — đủ phủ phần nhạt của nét chữ mờ, vệt nếp gấp / vân tay
        // dính vào chữ chỉ còn đoạn ngắn
        int dg = an.hc > 0f ? Math.round(0.3f * an.hc * an.k / d) : Math.round(L / 500f / d);
        if (dg < 2) dg = 2;
        if (dg > 250) dg = 250;
        float hcFull = an.hc > 0f ? an.hc * an.k : L / 90f;
        byte[] keepB = clusters(lq, cls, w, h, Math.min(tq + 13, WEAK_Q - 13), d, Math.max(8, L / 20), 1.6f * hcFull);
        // chữ nhỏ: cụm nhỏ gọn hơi tối (dấu thanh, chấm, dấu câu) sát lõi đậm cũng là lõi (keepF = cụm gọn, coreN = gần lõi)
        float fine = hcFull >= FINE_HC_HI ? 0f : hcFull <= FINE_HC_LO ? 1f : (FINE_HC_HI - hcFull) / (FINE_HC_HI - FINE_HC_LO);
        int fq = tq + Math.round(fine * (GROW_Q - tq));
        // vệt nếp gấp nhạt: ô có điểm hơi tối không màu (tối hơn WEAK_Q, không tối hơn tq) và không sát ô có nét (tối hơn
        // tq / mực màu) nối thành vạch mảnh, thẳng, dài (lineB) — không được lan qua, mẩu của nó không được lấy làm lõi; nét
        // chữ chạm vệt chỉ kéo theo phần sát chỗ chạm
        byte[] lineB;
        {
            byte[] inkB = new byte[nb], fb = new byte[nb];
            for (int y = 0; y < h; y++) {
                int off = y * w, boff = (y / d) * bw;
                for (int x = 0; x < w; x++) {
                    int q = lq[off + x] & 255;
                    int f = cls[off + x];
                    int b = boff + x / d;
                    if (q < tq || (f & 1) != 0) inkB[b] = 1;
                    else if (q < WEAK_Q && (f & 2) == 0) fb[b] = 1;
                }
            }
            for (int by = 0; by < bh; by++) {
                for (int bx = 0; bx < bw; bx++) {
                    int b = by * bw + bx;
                    if (fb[b] == 0) continue;
                    boolean nearInk = false;
                    for (int dy = -1; dy <= 1 && !nearInk; dy++) {
                        int yy = by + dy;
                        if (yy < 0 || yy >= bh) continue;
                        for (int dx = -1; dx <= 1; dx++) {
                            int xx = bx + dx;
                            if (xx >= 0 && xx < bw && inkB[yy * bw + xx] != 0) {
                                nearInk = true;
                                break;
                            }
                        }
                    }
                    if (nearInk) fb[b] = 0;
                }
            }
            inkB = null;
            lineB = lineBlocks(fb, bw, bh, d, 1.6f * hcFull);
        }
        byte[] keepF = null, coreN = null;
        if (fine > 0f) {
            keepF = clusters(lq, cls, w, h, fq, d, Math.max(3, Math.round(FINE_DIM * hcFull)), 1.6f * hcFull);
            coreN = new byte[nb];
            for (int y = 0; y < h; y++) {
                int off = y * w, boff = (y / d) * bw;
                for (int x = 0; x < w; x++) {
                    if ((lq[off + x] & 255) < dq || (cls[off + x] & 1) != 0) coreN[boff + x / d] = 1;
                }
            }
            Retouch.dilate(coreN, bw, bh, Math.max(1, Math.round(FINE_NEAR * hcFull / d)), Retouch.bounds(coreN, bw, bh));
            for (int i = 0; i < nb; i++) if (lineB[i] != 0) coreN[i] = 0;
        }
        // ô: 3 = có lõi đậm (lan xa), 2 = có lõi nhạt (lan ngắn), 1 = có điểm hơi tối (được lan qua); colB: 2 = ô có mực
        // màu rõ, 1 = ô có điểm hơi có màu tối hơn GROW_Q (phần nhạt của nét mực màu: chữ ký bút xanh mảnh)
        byte[] bs = new byte[nb];
        byte[] colB = new byte[nb];
        int k = an.k, aw = an.aw, ah = an.ah;
        byte[] rule = an.rule, rule2 = an.rule2;
        boolean small = L < SMALL_L;
        for (int y = 0; y < h; y++) {
            int off = y * w, boff = (y / d) * bw;
            int ay = y / k;
            int roff = ay < ah ? ay * aw : -1;
            for (int x = 0; x < w; x++) {
                int i = off + x;
                int q = lq[i] & 255;
                int f = cls[i];
                int b = boff + x / d;
                boolean seed = q < dq || (f & 1) != 0 || (q < tq && keepB[b] != 0) || (small && q < GROW_Q)
                        || (keepF != null && q < fq && keepF[b] != 0 && coreN[b] != 0);
                boolean inMask = false;
                // (lõi / điểm đường kẻ luôn tối hơn PROTECT_Q: điểm nền giấy khỏi đọc mặt nạ)
                if (roff >= 0 && q < PROTECT_Q) {
                    int ax = x / k;
                    if (ax < aw) {
                        inMask = (rule != null && rule[roff + ax] != 0) || (rule2 != null && rule2[roff + ax] != 0);
                        int rk = inMask ? ruleKind(lq, cls, w, h, x, y, roff + ax, an, tq) : 0;
                        if (rk == 1) {
                            cls[i] |= 8;
                            seed = true;
                        } else if (rk == 2) {
                            cls[i] |= 8 | 32;
                            seed = true;
                        }
                    }
                }
                if (seed) {
                    cls[i] |= 4;
                    // lõi đậm / mực màu: lan xa (3); lõi nhạt: lan ngắn (2); điểm thuộc (vùng) đường kẻ bảng: chỉ giữ,
                    // không lan (1) — vệt nếp gấp vắt qua / chạm đường kẻ không bị kéo theo
                    int sv = inMask ? 1 : (q < dq || (f & 1) != 0) ? 3 : 2;
                    if (bs[b] < sv) bs[b] = (byte) sv;
                    if (txt != null && keepB[b] != 0 && (cls[i] & 8) == 0 && (f & 1) == 0) txt[b] = 1;
                } else if ((q < GROW_Q || (f & 2) != 0) && bs[b] == 0 && lineB[b] == 0) {
                    bs[b] = 1;
                }
                if ((f & 1) != 0) colB[b] = 2;
                else if ((f & 2) != 0 && q < GROW_Q && colB[b] == 0) colB[b] = 1;
            }
        }
        keepB = null;
        keepF = null;
        coreN = null;
        lineB = null;
        byte[] reach = grow(bs, bw, bh, dg, Math.max(1, dg / 2));
        bs = null;
        // nét mực màu: lan từ ô có mực màu rõ qua các ô hơi có màu (vệt nếp gấp, bóng mờ không có màu) tối đa 2 cỡ chữ —
        // nối liền phần nhạt của nét ký mảnh mà không kéo theo cả dòng kẻ in màu nhạt của giấy vở chạm vào nét chữ
        byte[] reachC = colorReach(colB, bw, bh, Math.max(dg, Math.round(2f * hcFull / d)));
        colB = null;
        // giữ: lõi + điểm tối hơn GROW_Q lan tới được + điểm hơi có màu nối với mực màu; rồi viền (tối hơn WEAK_Q) sát các
        // điểm đó
        byte[] near = new byte[n];
        boolean any = false;
        for (int y = 0; y < h; y++) {
            int off = y * w, boff = (y / d) * bw;
            for (int x = 0; x < w; x++) {
                int i = off + x;
                int f = cls[i];
                int q = lq[i] & 255;
                int b = boff + x / d;
                if ((f & 4) != 0 || (reach[b] != 0 && (q < GROW_Q || (f & 2) != 0))
                        || (reachC != null && reachC[b] != 0 && (f & 2) != 0 && q < GROW_Q)) {
                    cls[i] |= 16;
                    near[i] = 1;
                    any = true;
                }
            }
        }
        reach = null;
        reachC = null;
        if (any) Retouch.dilate(near, w, h, Math.max(1, Math.round(L / 1400f)), Retouch.bounds(near, w, h));
        // đường cong tông: chuẩn hoá v (0..2) -> 0..255, mũ 1,5 (t * sqrt(t))
        final int LUT_SCALE = 1024, LUT_N = 2048;
        int[] lut = new int[LUT_N];
        float inv = 1f / (TONE_WP - TONE_BP);
        for (int i = 0; i < LUT_N; i++) {
            float v = i / (float) LUT_SCALE;
            float t = (v - TONE_BP) * inv;
            if (t <= 0f) lut[i] = 0;
            else if (t >= 1f) lut[i] = 255;
            else lut[i] = (int) (t * (float) Math.sqrt(t) * 255f + 0.5f);
        }
        float[] rowR = new float[w], rowG = new float[w], rowB = new float[w];
        for (int y = 0; y < h; y++) {
            int off = y * w;
            boolean rowAny = false;
            for (int x = 0; x < w && !rowAny; x++) rowAny = keep(lq, cls, near, off + x);
            if (!rowAny) {
                for (int x = 0; x < w; x++) px[off + x] = 0xFFFFFFFF;
                continue;
            }
            bg.row(y, rowR, rowG, rowB);
            for (int x = 0; x < w; x++) {
                if (!keep(lq, cls, near, off + x)) {
                    px[off + x] = 0xFFFFFFFF;
                    continue;
                }
                int c = px[off + x];
                float r = ((c >> 16) & 255) / rowR[x];
                float g = ((c >> 8) & 255) / rowG[x];
                float b = (c & 255) / rowB[x];
                float lum = 0.299f * r + 0.587f * g + 0.114f * b;
                int ir, ig, ib;
                if ((cls[off + x] & 8) != 0) {
                    // đường kẻ bảng: làm đậm theo bảng (đường kẻ mảnh, nhạt vẫn rõ sau khi lọc)
                    float gn = (cls[off + x] & 32) != 0 ? an.ruleGain2 : an.ruleGain;
                    ir = ig = ib = lut[idx(1f - gn * (1f - lum), LUT_SCALE, LUT_N)];
                    px[off + x] = 0xFF000000 | (ir << 16) | (ig << 8) | ib;
                    continue;
                }
                float mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
                float mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
                float q = (mx - mn - 0.10f) / 0.16f;
                if (q <= 0f) {
                    ir = ig = ib = lut[idx(lum, LUT_SCALE, LUT_N)];
                } else {
                    if (q > 1f) q = 1f;
                    q = q * 1.3f;
                    r = lum + (r - lum) * q;
                    g = lum + (g - lum) * q;
                    b = lum + (b - lum) * q;
                    ir = lut[idx(r, LUT_SCALE, LUT_N)];
                    ig = lut[idx(g, LUT_SCALE, LUT_N)];
                    ib = lut[idx(b, LUT_SCALE, LUT_N)];
                }
                px[off + x] = 0xFF000000 | (ir << 16) | (ig << 8) | ib;
            }
        }
    }

    // ================================================================== phân tích: cỡ chữ, lưới bảng

    /** Kết quả phân tích ở độ phân giải thấp (cạnh dài ~ANALYSIS_LONG, khối k x k điểm ảnh). */
    static final class Analysis {
        int k, aw, ah;
        /** Cỡ chữ (điểm ảnh phân tích); 0 = không đủ chữ để nắn. hcT: cỡ chữ theo chiều ngang (dùng khi trang xoay ngang). */
        float hc, hcT;
        int tmax, stride;
        /**
         * Mặt nạ đường kẻ bảng (thuộc lưới), đã nới 1 điểm: rule — từ mặt nạ chặt (bảng in rõ), rule2 — từ mặt nạ lỏng
         * (thêm đường kẻ mảnh / nhạt); null nếu không có. Điểm trong mặt nạ tối hơn ruleQ / ruleQ2, hoặc có độ đậm hiệu
         * dụng (cộng điểm sát bên tối nhất) tối hơn ruleQE / ruleQE2, được giữ và làm đậm.
         */
        byte[] rule, rule2;
        /**
         * Dải quanh đường tâm của các đường kẻ thuộc lưới (cả hai mặt nạ; null nếu không có): đường tâm làm trơn bằng trung
         * vị trượt nên phủ cả chỗ đường kẻ in mờ bị đứt và không lệch theo vệt nếp gấp / nét chữ dính vào đường kẻ.
         */
        byte[] ruleC;
        int ruleQ = PROTECT_Q, ruleQ2 = PROTECT_Q, ruleQE = 0, ruleQE2 = 0;
        /** Hệ số làm đậm đường kẻ của từng mặt nạ (1 = giữ nguyên tông). */
        float ruleGain = 1f, ruleGain2 = 1f;
        /** Mẫu đường tâm các đường kẻ ngang / dọc thuộc lưới (dùng để nắn). */
        Lines hr = new Lines(), vr = new Lines();
    }

    /**
     * Ảnh phân tích = độ sáng nhỏ nhất của mỗi khối k x k (giữ được nét mảnh). Đo cỡ chữ trên mặt nạ "chặt" (tối hơn tq);
     * tìm lưới bảng trên mặt nạ chặt (bảng in rõ — dùng để nắn và giữ nét) và trên mặt nạ "lỏng" (tối hơn 0,90 — thêm
     * đường kẻ mảnh / nhạt để giữ nét). Vệt nếp gấp, gạch chân đơn lẻ không thuộc lưới nên không được tính.
     */
    static Analysis analyze(byte[] lq, int w, int h, int tq) {
        return analyze(lq, w, h, tq, false);
    }

    /**
     * overhang: đường kẻ thò ra ngoài phạm vi giao điểm của lưới quá OVERHANG cỡ chữ không thuộc lưới (vệt nếp gấp đậm
     * vắt ngang bảng, đã thẳng sau khi nắn, chạy tiếp tới mép giấy) — chỉ dùng trên ảnh đã nắn.
     */
    static Analysis analyze(byte[] lq, int w, int h, int tq, boolean overhang) {
        Analysis an = new Analysis();
        int L = Math.max(w, h);
        int k = Math.max(1, Math.round(L / (float) ANALYSIS_LONG));
        int aw = w / k, ah = h / k;
        an.k = k;
        an.aw = aw;
        an.ah = ah;
        if (aw < 16 || ah < 16) return an;
        int nA = aw * ah;
        byte[] amin = new byte[nA], strict = new byte[nA], loose = new byte[nA];
        for (int y = 0; y < ah; y++) {
            for (int x = 0; x < aw; x++) {
                int mn = 255;
                for (int dy = 0; dy < k; dy++) {
                    int o = (y * k + dy) * w + x * k;
                    for (int dx = 0; dx < k; dx++) {
                        int q = lq[o + dx] & 255;
                        if (q < mn) mn = q;
                    }
                }
                amin[y * aw + x] = (byte) mn;
                if (mn < tq) strict[y * aw + x] = 1;
                if (mn < LOOSE_Q) loose[y * aw + x] = 1;
            }
        }
        int[] lab = new int[nA];
        int[] queue = new int[nA];
        float[] wOut = new float[1];
        float hc = textHeight(strict, aw, ah, lab, queue, wOut);
        an.hc = hc;
        an.hcT = wOut[0];
        if (hc <= 0f) return an;
        an.tmax = Math.max(2, Math.round(hc * 0.35f));
        an.stride = Math.max(4, Math.round(hc * 1.25f));
        // bảng in rõ: tìm trên mặt nạ chặt (vệt nếp gấp nhạt không lọt vào) — dùng để nắn và giữ nét; thêm lượt trên mặt
        // nạ lỏng để giữ cả đường kẻ mảnh / nhạt (chỉ dùng để nắn khi lượt chặt không thấy bảng)
        boolean strictGrid = grid(an, strict, amin, lab, queue, true, overhang);
        grid(an, loose, amin, lab, queue, !strictGrid, overhang);
        return an;
    }

    /**
     * Lưới bảng trên mặt nạ m (ảnh phân tích): đường kẻ ngang / dọc dài, mảnh, đủ thẳng; chỉ giữ "lõi lưới" — mỗi đường
     * cắt ít nhất 2 đường vuông góc còn lại, độ đậm không nhạt hơn hẳn các đường khác của bảng (trừ đường nhạt dừng đúng
     * ở hai đường vuông góc ngoài cùng: đường kẻ in mờ của chính bảng đó), tổng cộng >= 3 đường một hướng và >= 2 đường
     * hướng kia; cắt bỏ phần thò ra ngoài các giao điểm (đầu nào dừng ở đầu mút chung của bảng thì giữ trọn). Ghi mặt nạ,
     * dải đường tâm (an.ruleC) + mẫu đường tâm vào an. Trả về true nếu có lưới.
     */
    static boolean grid(Analysis an, byte[] m, byte[] amin, int[] lab, int[] queue, boolean primary, boolean overhang) {
        int aw = an.aw, ah = an.ah, nA = aw * ah;
        float hc = an.hc;
        int tmax = an.tmax;
        int[] hrn = new int[nA], vrn = new int[nA];
        runLengths(m, aw, ah, hrn, vrn);
        byte[] th = new byte[nA], tv = new byte[nA];
        for (int i = 0; i < nA; i++) {
            if (m[i] == 0) continue;
            if (vrn[i] <= tmax || hrn[i] >= 3 * tmax) th[i] = 1;
            if (hrn[i] <= tmax || vrn[i] >= 3 * tmax) tv[i] = 1;
        }
        hrn = null;
        vrn = null;
        int[] hId = new int[nA], vId = new int[nA];
        Rules hs = new Rules(), vs = new Rules();
        findRules(th, amin, aw, ah, true, Math.max(Math.round(8f * hc), aw / 10), tmax, lab, queue, hId, hs);
        findRules(tv, amin, aw, ah, false, Math.max(Math.round(8f * hc), ah / 14), tmax, lab, queue, vId, vs);
        th = null;
        tv = null;
        if (hs.n == 0 || vs.n == 0) return false;
        // lưới: cặp (đường ngang, đường dọc) có điểm chung
        int nh = hs.n, nv = vs.n;
        boolean[] pair = new boolean[nh * nv];
        // phạm vi giao nhau của từng cặp: theo x (dọc theo đường ngang) và theo y (dọc theo đường dọc)
        int[] pxLo = new int[nh * nv], pxHi = new int[nh * nv], pyLo = new int[nh * nv], pyHi = new int[nh * nv];
        for (int p = 0; p < nh * nv; p++) {
            pxLo[p] = Integer.MAX_VALUE;
            pxHi[p] = -1;
            pyLo[p] = Integer.MAX_VALUE;
            pyHi[p] = -1;
        }
        for (int i = 0; i < nA; i++) {
            if (hId[i] == 0 || vId[i] == 0) continue;
            int p = (hId[i] - 1) * nv + vId[i] - 1;
            pair[p] = true;
            int x = i % aw, y = i / aw;
            if (x < pxLo[p]) pxLo[p] = x;
            if (x > pxHi[p]) pxHi[p] = x;
            if (y < pyLo[p]) pyLo[p] = y;
            if (y > pyHi[p]) pyHi[p] = y;
        }
        // lõi lưới: lặp loại đường cắt < 2 đường vuông góc còn lại, hoặc nhạt hơn hẳn các đường kẻ khác của bảng theo cả độ
        // đậm lẫn độ đậm hiệu dụng (đường kẻ mảnh ở ảnh nhỏ nằm vắt qua 2 hàng điểm ảnh thì từng hàng nhạt nhưng tổng vẫn
        // đậm như các đường khác) — vệt nếp gấp vắt qua bảng in đậm. Ngoại lệ: đường nhạt mà HAI ĐẦU đều dừng đúng ở đường
        // vuông góc ngoài cùng nó cắt (lệch không quá margin) và cắt >= 2 đường đậm là đường kẻ của chính bảng đó in mờ /
        // thiếu sáng một phía (viền trái của bảng mờ dần) — loại nó thì mọi đường kẻ ngang mất giao điểm bên trái; vệt nếp
        // gấp thì chạy tiếp qua đường kẻ, mẩu vệt nếp gấp trong bảng thì dừng lưng chừng giữa ô. Cần >= 3 đường một hướng
        // và >= 2 đường hướng kia.
        boolean[] gH = new boolean[nh], gV = new boolean[nv];
        for (int a = 0; a < nh; a++) gH[a] = hs.ok[a];
        for (int b = 0; b < nv; b++) gV[b] = vs.ok[b];
        int[] dk = new int[nh + nv];
        int lim = 255, limE = 255;
        int over = Math.round(OVERHANG * hc);
        int margin = 2 * tmax + 2;
        boolean changed = true;
        while (changed) {
            changed = false;
            int nd = 0;
            for (int a = 0; a < nh; a++) if (gH[a]) dk[nd++] = hs.dark[a];
            for (int b = 0; b < nv; b++) if (gV[b]) dk[nd++] = vs.dark[b];
            if (nd == 0) break;
            java.util.Arrays.sort(dk, 0, nd);
            lim = dk[nd / 2] + RULE_DARK_SPREAD_Q;
            nd = 0;
            for (int a = 0; a < nh; a++) if (gH[a]) dk[nd++] = hs.darkE[a];
            for (int b = 0; b < nv; b++) if (gV[b]) dk[nd++] = vs.darkE[b];
            java.util.Arrays.sort(dk, 0, nd);
            limE = dk[nd / 2] + RULE_DARK_SPREAD_Q;
            for (int a = 0; a < nh; a++) {
                if (!gH[a]) continue;
                int c = 0, cs = 0, lo = Integer.MAX_VALUE, hi = -1;
                for (int b = 0; b < nv; b++) {
                    int p = a * nv + b;
                    if (!gV[b] || !pair[p]) continue;
                    c++;
                    if (!(vs.dark[b] > lim && vs.darkE[b] > limE)) cs++;
                    if (pxLo[p] < lo) lo = pxLo[p];
                    if (pxHi[p] > hi) hi = pxHi[p];
                }
                boolean faint = hs.dark[a] > lim && hs.darkE[a] > limE;
                if (c < 2 || (faint && (cs < 2 || lo - hs.a0[a] > margin || hs.a1[a] - hi > margin))) {
                    gH[a] = false;
                    changed = true;
                }
            }
            for (int b = 0; b < nv; b++) {
                if (!gV[b]) continue;
                int c = 0, cs = 0, lo = Integer.MAX_VALUE, hi = -1;
                for (int a = 0; a < nh; a++) {
                    int p = a * nv + b;
                    if (!gH[a] || !pair[p]) continue;
                    c++;
                    if (!(hs.dark[a] > lim && hs.darkE[a] > limE)) cs++;
                    if (pyLo[p] < lo) lo = pyLo[p];
                    if (pyHi[p] > hi) hi = pyHi[p];
                }
                boolean faint = vs.dark[b] > lim && vs.darkE[b] > limE;
                if (c < 2 || (faint && (cs < 2 || lo - vs.a0[b] > margin || vs.a1[b] - hi > margin))) {
                    gV[b] = false;
                    changed = true;
                }
            }
        }
        int cH = 0, cV = 0;
        for (int a = 0; a < nh; a++) if (gH[a]) cH++;
        for (int b = 0; b < nv; b++) if (gV[b]) cV++;
        if (Math.min(cH, cV) < 2 || Math.max(cH, cV) < 3) return false;
        // phạm vi giao điểm với các đường còn lại
        int[] hLo = new int[nh], hHi = new int[nh], vLo = new int[nv], vHi = new int[nv];
        for (int i = 0; i < nh; i++) {
            hLo[i] = Integer.MAX_VALUE;
            hHi[i] = -1;
        }
        for (int i = 0; i < nv; i++) {
            vLo[i] = Integer.MAX_VALUE;
            vHi[i] = -1;
        }
        for (int i = 0; i < nA; i++) {
            if (hId[i] == 0 || vId[i] == 0) continue;
            int a = hId[i] - 1, b = vId[i] - 1;
            if (!gH[a] || !gV[b]) continue;
            int x = i % aw, y = i / aw;
            if (x < hLo[a]) hLo[a] = x;
            if (x > hHi[a]) hHi[a] = x;
            if (y < vLo[b]) vLo[b] = y;
            if (y > vHi[b]) vHi[b] = y;
        }
        // đầu mút chung của các đường cùng hướng (viền bảng, kể cả khi đường viền in mờ không dò ra): đường kẻ của bảng dừng ở
        // đó, vệt nếp gấp chạy tiếp. Đường chỉ bị coi là thò ra ngoài khi vượt cả giao điểm ngoài cùng của chính nó lẫn đầu
        // mút chung quá OVERHANG cỡ chữ
        int[] refH = commonEnds(hs, gH, nh, dk), refV = commonEnds(vs, gV, nv, dk);
        boolean[] hOutLo = new boolean[nh], hOutHi = new boolean[nh], vOutLo = new boolean[nv], vOutHi = new boolean[nv];
        for (int a = 0; a < nh; a++) {
            if (!gH[a]) continue;
            hOutLo[a] = hLo[a] - hs.a0[a] > over && refH[0] - hs.a0[a] > over;
            hOutHi[a] = hs.a1[a] - hHi[a] > over && hs.a1[a] - refH[1] > over;
        }
        for (int b = 0; b < nv; b++) {
            if (!gV[b]) continue;
            vOutLo[b] = vLo[b] - vs.a0[b] > over && refV[0] - vs.a0[b] > over;
            vOutHi[b] = vs.a1[b] - vHi[b] > over && vs.a1[b] - refV[1] > over;
        }
        if (overhang) {
            for (int a = 0; a < nh; a++) {
                if (gH[a] && (hOutLo[a] || hOutHi[a])) gH[a] = false;
            }
            for (int b = 0; b < nv; b++) {
                if (gV[b] && (vOutLo[b] || vOutHi[b])) gV[b] = false;
            }
        }
        // phần được giữ của mỗi đường: tới giao điểm ngoài cùng (+ margin) — phần thò ra ngoài bị cắt; riêng đầu nào dừng đúng
        // ở đầu mút chung của bảng (lệch không quá margin) thì giữ tới hết đầu đó: đường viền bên ấy in mờ, không dò ra thì
        // khúc ngoài giao điểm cuối vẫn là đường kẻ của bảng
        for (int a = 0; a < nh; a++) {
            if (!gH[a]) continue;
            hLo[a] = Math.abs(hs.a0[a] - refH[0]) <= margin ? hs.a0[a] : hLo[a] - margin;
            hHi[a] = Math.abs(hs.a1[a] - refH[1]) <= margin ? hs.a1[a] : hHi[a] + margin;
        }
        for (int b = 0; b < nv; b++) {
            if (!gV[b]) continue;
            vLo[b] = Math.abs(vs.a0[b] - refV[0]) <= margin ? vs.a0[b] : vLo[b] - margin;
            vHi[b] = Math.abs(vs.a1[b] - refV[1]) <= margin ? vs.a1[b] : vHi[b] + margin;
        }
        byte[] rule = new byte[nA];
        boolean anyRule = false;
        for (int i = 0; i < nA; i++) {
            int x = i % aw, y = i / aw;
            int a = hId[i] - 1, b = vId[i] - 1;
            if ((a >= 0 && gH[a] && x >= hLo[a] && x <= hHi[a]) || (b >= 0 && gV[b] && y >= vLo[b] && y <= vHi[b])) {
                rule[i] = 1;
                anyRule = true;
            }
        }
        if (!anyRule) return false;
        Retouch.dilate(rule, aw, ah, 1, Retouch.bounds(rule, aw, ah));
        if (an.ruleC == null) an.ruleC = new byte[nA];
        int rad = Math.max(2, Math.round(hc)), half = Math.max(1, tmax / 2);
        for (int a = 0; a < nh; a++) {
            if (gH[a]) hs.band(a, Math.max(hs.a0[a], hLo[a]), Math.min(hs.a1[a], hHi[a]), rad, half, true, aw, ah, an.ruleC);
        }
        for (int b = 0; b < nv; b++) {
            if (gV[b]) vs.band(b, Math.max(vs.a0[b], vLo[b]), Math.min(vs.a1[b], vHi[b]), rad, half, false, aw, ah, an.ruleC);
        }
        // chỉ giữ điểm không nhạt hơn hẳn các đường kẻ của bảng (vệt nếp gấp dính vào đường kẻ thì không); làm đậm theo
        // độ đậm trung vị của cả bảng
        int med = lim - RULE_DARK_SPREAD_Q;
        float gain = 1f + (RULE_GAIN - 1f) * Math.max(0f, Math.min(1f, (med - GAIN_LO_Q) / (float) (GAIN_HI_Q - GAIN_LO_Q)));
        if (an.rule == null) {
            an.rule = rule;
            an.ruleQ = Math.min(PROTECT_Q, lim + 1);
            an.ruleQE = Math.min(PROTECT_Q, limE + 1);
            an.ruleGain = gain;
        } else {
            an.rule2 = rule;
            an.ruleQ2 = Math.min(PROTECT_Q, lim + 1);
            an.ruleQE2 = Math.min(PROTECT_Q, limE + 1);
            an.ruleGain2 = gain;
        }
        if (!primary) return true;
        int win = 2 * Math.max(2, Math.round(hc)) + 1;
        for (int a = 0; a < nh; a++) {
            if (gH[a]) hs.sample(a, Math.max(hs.a0[a], hLo[a]), Math.min(hs.a1[a], hHi[a]), an.stride, win, true, an.hr);
        }
        for (int b = 0; b < nv; b++) {
            if (gV[b]) vs.sample(b, Math.max(vs.a0[b], vLo[b]), Math.min(vs.a1[b], vHi[b]), an.stride, win, false, an.vr);
        }
        return true;
    }

    /**
     * Đầu mút chung {đầu, cuối} của các đường còn trong lưới (g): phân vị 1/4 của các đầu a0 và 3/4 của các cuối a1 (làm
     * tròn về phía trong) — tới một phần tư số đường là vệt nếp gấp chạy dài hơn thì vẫn ra đúng viền bảng. buf: mảng tạm
     * (>= n phần tử).
     */
    static int[] commonEnds(Rules rs, boolean[] g, int n, int[] buf) {
        int m = 0;
        for (int i = 0; i < n; i++) if (g[i]) buf[m++] = rs.a0[i];
        if (m == 0) return new int[]{0, 0};
        java.util.Arrays.sort(buf, 0, m);
        int q = Math.min(m - 1, (m + 3) / 4);
        int lo = buf[q];
        m = 0;
        for (int i = 0; i < n; i++) if (g[i]) buf[m++] = rs.a1[i];
        java.util.Arrays.sort(buf, 0, m);
        int hi = buf[m - 1 - q];
        return new int[]{lo, hi};
    }

    /** Các đường kẻ dài tìm được trên một hướng: khoảng a0..a1 theo chiều dọc đường, đường tâm cen (cov = 0: thiếu). */
    static final class Rules {
        int n;
        int[] a0 = new int[16], a1 = new int[16];
        float[][] cen = new float[16][];
        int[][] cov = new int[16][];
        /**
         * Độ đậm (trung vị độ sáng nhỏ nhất theo bề ngang nét, 0..255), độ đậm hiệu dụng (trung vị của 255 - tổng độ tối
         * điểm tối nhất và điểm sát bên tối hơn theo bề ngang nét, không âm) và cờ "đủ thẳng" của từng đường.
         */
        int[] dark = new int[16], darkE = new int[16];
        boolean[] ok = new boolean[16];

        void add(int s, int e, float[] c, int[] v, int dk, int dkE, boolean straight) {
            if (n == a0.length) {
                a0 = java.util.Arrays.copyOf(a0, n * 2);
                a1 = java.util.Arrays.copyOf(a1, n * 2);
                cen = java.util.Arrays.copyOf(cen, n * 2);
                cov = java.util.Arrays.copyOf(cov, n * 2);
                dark = java.util.Arrays.copyOf(dark, n * 2);
                darkE = java.util.Arrays.copyOf(darkE, n * 2);
                ok = java.util.Arrays.copyOf(ok, n * 2);
            }
            a0[n] = s;
            a1[n] = e;
            cen[n] = c;
            cov[n] = v;
            dark[n] = dk;
            darkE[n] = dkE;
            ok[n] = straight;
            n++;
        }

        /** Lấy mẫu đường tâm của đường r trong [s, e] (trung vị trượt cửa sổ win, mỗi stride điểm ảnh) vào out. */
        void sample(int r, int s, int e, int stride, int win, boolean horiz, Lines out) {
            float[] c = cen[r];
            int[] v = cov[r];
            int base = a0[r];
            float[] buf = new float[win];
            int rad = win / 2;
            int ln = -1;
            for (int a = s + stride / 2; a <= e; a += stride) {
                int m = 0;
                for (int t = a - rad; t <= a + rad; t++) {
                    if (t < s || t > e || v[t - base] == 0) continue;
                    buf[m++] = c[t - base];
                }
                if (m * 2 < win) continue;
                sortSmall(buf, m);
                float med = (m & 1) == 1 ? buf[m / 2] : (buf[m / 2 - 1] + buf[m / 2]) * 0.5f;
                if (ln < 0) ln = out.newLine();
                if (horiz) out.add(ln, a, med, 2f);
                else out.add(ln, med, a, 2f);
            }
        }

        /**
         * Đánh dấu vào out (ảnh aw x ah) dải rộng 2 * half + 1 quanh đường tâm của đường r trong [s, e]; đường tâm tại mỗi vị
         * trí = trung vị các tâm trong cửa sổ +-rad (bỏ chỗ đứt) — chỗ đường kẻ đứt vẫn được phủ, mẩu nét dính vào đường kẻ
         * không kéo lệch dải.
         */
        void band(int r, int s, int e, int rad, int half, boolean horiz, int aw, int ah, byte[] out) {
            float[] c = cen[r];
            int[] v = cov[r];
            int base = a0[r];
            float[] buf = new float[2 * rad + 1];
            for (int a = s; a <= e; a++) {
                int m = 0;
                for (int t = a - rad; t <= a + rad; t++) {
                    if (t < s || t > e || v[t - base] == 0) continue;
                    buf[m++] = c[t - base];
                }
                if (m == 0) continue;
                sortSmall(buf, m);
                int mid = (int) (buf[m / 2] + 0.5f);
                for (int d = -half; d <= half; d++) {
                    int b = mid + d;
                    if (horiz) {
                        if (b >= 0 && b < ah) out[b * aw + a] = 1;
                    } else if (b >= 0 && b < aw) {
                        out[a * aw + b] = 1;
                    }
                }
            }
        }
    }

    /**
     * Đường kẻ dài (ngang: horiz = true) trong mặt nạ nét mảnh m: thành phần liên thông trải dài >= minLen, phủ kín
     * gần hết chiều dài và mỏng. Ghi chỉ số (1..) của đường vào id, đường tâm vào out.
     */
    static void findRules(byte[] m, byte[] amin, int w, int h, boolean horiz, int minLen, int tmax, int[] lab,
                          int[] queue, int[] id, Rules out) {
        int[] dh = new int[256], dhE = new int[256];
        int n = w * h;
        for (int i = 0; i < n; i++) lab[i] = 0;
        int cur = 0;
        for (int start = 0; start < n; start++) {
            if (m[start] == 0 || lab[start] != 0) continue;
            cur++;
            int head = 0, tail = 0;
            queue[tail++] = start;
            lab[start] = cur;
            int minX = w, maxX = -1, minY = h, maxY = -1;
            while (head < tail) {
                int i = queue[head++];
                int x = i % w, y = i / w;
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
                for (int dy = -1; dy <= 1; dy++) {
                    int yy = y + dy;
                    if (yy < 0 || yy >= h) continue;
                    for (int dx = -1; dx <= 1; dx++) {
                        int xx = x + dx;
                        if (xx < 0 || xx >= w) continue;
                        int j = yy * w + xx;
                        if (m[j] != 0 && lab[j] == 0) {
                            lab[j] = cur;
                            queue[tail++] = j;
                        }
                    }
                }
            }
            int a0 = horiz ? minX : minY, a1 = horiz ? maxX : maxY;
            int b0 = horiz ? minY : minX, b1 = horiz ? maxY : maxX;
            int len = a1 - a0 + 1;
            if (len < minLen) continue;
            float[] cen = new float[len];
            int[] cov = new int[len];
            int covered = 0;
            for (int q = 0; q < 256; q++) {
                dh[q] = 0;
                dhE[q] = 0;
            }
            int bLim = horiz ? h : w;
            for (int a = a0; a <= a1; a++) {
                int c = 0, mn = 255, bm = -1;
                long sum = 0;
                for (int b = b0; b <= b1; b++) {
                    int i = horiz ? b * w + a : a * w + b;
                    if (lab[i] == cur) {
                        c++;
                        sum += b;
                        int q = amin[i] & 255;
                        if (q < mn) {
                            mn = q;
                            bm = b;
                        }
                    }
                }
                cov[a - a0] = c;
                if (c > 0) {
                    covered++;
                    cen[a - a0] = sum / (float) c;
                    dh[mn]++;
                    // điểm sát bên (theo bề ngang nét) tối hơn của điểm tối nhất; chỉ nét mảnh (hai điểm cách 2 về hai phía
                    // là giấy) mới được tính độ đậm hiệu dụng — vệt nếp gấp rộng thì lấy đúng điểm tối nhất
                    int qn = 255, far = 255;
                    if (bm > 0) qn = amin[horiz ? (bm - 1) * w + a : a * w + bm - 1] & 255;
                    if (bm + 1 < bLim) qn = Math.min(qn, amin[horiz ? (bm + 1) * w + a : a * w + bm + 1] & 255);
                    if (bm > 1) far = amin[horiz ? (bm - 2) * w + a : a * w + bm - 2] & 255;
                    if (bm + 2 < bLim) far = Math.min(far, amin[horiz ? (bm + 2) * w + a : a * w + bm + 2] & 255);
                    dhE[far >= LOOSE_Q ? 255 - Math.min(255, (255 - mn) + (255 - qn)) : mn]++;
                }
            }
            if (covered * 4 < len * 3 || tail > covered * (tmax + 2)) continue;
            // độ đậm: trung vị; độ nghiêng đầu - cuối (trung bình đường tâm 1/6 đầu và 1/6 cuối) <= 0,25
            int acc = 0, dk = 255;
            for (int q = 0; q < 256; q++) {
                acc += dh[q];
                if (acc * 2 >= covered) {
                    dk = q;
                    break;
                }
            }
            int accE = 0, dkE = 255;
            for (int q = 0; q < 256; q++) {
                accE += dhE[q];
                if (accE * 2 >= covered) {
                    dkE = q;
                    break;
                }
            }
            int part = Math.max(1, len / 6);
            float s0 = 0f, s1 = 0f;
            int c0 = 0, c1 = 0;
            for (int a = 0; a < part; a++) {
                if (cov[a] > 0) {
                    s0 += cen[a];
                    c0++;
                }
                if (cov[len - 1 - a] > 0) {
                    s1 += cen[len - 1 - a];
                    c1++;
                }
            }
            boolean straight = c0 > 0 && c1 > 0 && Math.abs(s1 / c1 - s0 / c0) <= 0.25f * len;
            out.add(a0, a1, cen, cov, dk, dkE, straight);
            int rid = out.n;
            for (int q = 0; q < tail; q++) id[queue[q]] = rid;
        }
    }

    // ================================================================== ước lượng trường dịch chuyển

    /**
     * Dò dòng chữ trên ảnh đã làm sạch (nền trắng) + đường kẻ bảng của an, khớp trường dịch chuyển làm chúng thẳng.
     * Dòng chữ chạy dọc (trang chụp xoay ngang) thì làm trên ảnh chuyển vị. Null nếu không đủ dữ liệu hoặc trang đã phẳng.
     */
    static Field estimate(int[] px, int w, int h, Analysis an) {
        int k = an.k, aw = an.aw, ah = an.ah;
        if (Math.min(aw, ah) < MIN_ANALYSIS || an.hc < 3f) return null;
        int nA = aw * ah;
        // mực chữ: trung bình khối k x k của ảnh đã làm sạch tối hơn 160, trừ đường kẻ bảng và các khối mực màu rõ cỡ con
        // dấu (khung lớn hơn 2,5 cỡ chữ theo cả hai chiều: vòng dấu cạnh một dòng chữ bị ghép nhầm thành đoạn dòng chữ, làm
        // cong trang phẳng); chữ viết bút xanh vẫn được tính — trừ khi bỏ khối màu thì không còn đủ dòng
        byte[] ink = new byte[nA], inkC = new byte[nA];
        int kk = k * k;
        boolean anyColor = false;
        for (int y = 0; y < ah; y++) {
            for (int x = 0; x < aw; x++) {
                int s = 0, sc = 0;
                for (int dy = 0; dy < k; dy++) {
                    int o = (y * k + dy) * w + x * k;
                    for (int dx = 0; dx < k; dx++) {
                        int c = px[o + dx];
                        int r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
                        int l = 299 * r + 587 * g + 114 * b;
                        s += l;
                        int mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
                        int mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
                        sc += mx - mn > 60 ? 255000 : l;
                    }
                }
                int i = y * aw + x;
                if ((an.rule == null || an.rule[i] == 0) && (an.rule2 == null || an.rule2[i] == 0)) {
                    if (s < 160 * 1000 * kk) ink[i] = 1;
                    if (sc < 160 * 1000 * kk) inkC[i] = 1;
                    if (ink[i] != inkC[i]) anyColor = true;
                }
            }
        }
        if (anyColor) anyColor = keepSmallColor(ink, inkC, aw, ah, 2.5f * an.hc);
        Lines tl = new Lines();
        int nt = -1;
        if (anyColor) {
            nt = textLines(inkC, aw, ah, an.hc, tl);
            if (nt >= 3) {
                ink = inkC;
            } else {
                tl = new Lines();
                nt = -1;
            }
        }
        inkC = null;
        if (nt < 0) nt = textLines(ink, aw, ah, an.hc, tl);
        // hướng dòng chữ: thử cả ảnh chuyển vị (cỡ chữ đo theo chiều ngang); hướng đúng cho dòng dài hơn và mượt hơn hẳn
        byte[] inkT = new byte[nA];
        for (int y = 0; y < ah; y++) {
            for (int x = 0; x < aw; x++) inkT[x * ah + y] = ink[y * aw + x];
        }
        ink = null;
        float hcT = an.hcT > 0f ? an.hcT : an.hc;
        Lines tlT = new Lines();
        int ntT = textLines(inkT, ah, aw, hcT, tlT);
        inkT = null;
        boolean rot = lineScore(tlT) > 1.5 * lineScore(tl);
        int strd = rot ? Math.max(4, Math.round(hcT * 1.25f)) : an.stride;
        Lines hl = new Lines(), vl = new Lines();
        int nh;
        if (!rot) {
            hl.append(an.hr, false);
            nh = hl.count;
            hl.append(tl, false);
            hl.pitch = tl.pitch;
            vl.append(an.vr, false);
        } else {
            hl.append(an.vr, true);
            nh = hl.count;
            hl.append(tlT, false);
            hl.pitch = tlT.pitch;
            vl.append(an.hr, true);
        }
        int fw = rot ? ah : aw, fh = rot ? aw : ah;
        int gs = Math.max(8, Math.round(Math.max(aw, ah) / (float) GRID_CELLS));
        int gw = (fw + gs - 1) / gs + 1, gh = (fh + gs - 1) / gs + 1;
        int N = gw * gh;
        double[] dyF = new double[N], dxF = new double[N];
        double mx = fitField(fw, fh, gs, gw, gh, hl, nh, vl, strd, dxF, dyF);
        if (!(mx >= MIN_SHIFT * Math.max(aw, ah))) return null;
        Field f = new Field();
        f.step = gs * k;
        f.ox = (k - 1) / 2f;
        if (!rot) {
            f.gw = gw;
            f.gh = gh;
            f.dx = new float[N];
            f.dy = new float[N];
            for (int i = 0; i < N; i++) {
                f.dx[i] = (float) (dxF[i] * k);
                f.dy[i] = (float) (dyF[i] * k);
            }
            f.hrules = nh;
            f.vrules = vl.count;
        } else {
            // chuyển vị trường về toạ độ ảnh: nút (i, j) <- nút (j, i) của ảnh chuyển vị, đổi vai dx / dy
            f.gw = gh;
            f.gh = gw;
            f.dx = new float[N];
            f.dy = new float[N];
            for (int j = 0; j < f.gh; j++) {
                for (int i = 0; i < f.gw; i++) {
                    f.dx[j * f.gw + i] = (float) (dyF[i * gw + j] * k);
                    f.dy[j * f.gw + i] = (float) (dxF[i * gw + j] * k);
                }
            }
            f.hrules = vl.count;
            f.vrules = nh;
        }
        f.lines = rot ? ntT : nt;
        f.maxShift = (float) (mx * k);
        f.rotated = rot;
        return f;
    }

    /**
     * Khớp trường (toạ độ ảnh phân tích fw x fh, lưới gw x gh bước gs) từ đường ngang hl (nh đường kẻ đầu, còn lại dòng
     * chữ) và đường dọc vl. Ghi vào dxF, dyF (đã nhân hệ số thu nhỏ nếu cần để không gập); trả về dịch chuyển lớn nhất,
     * 0 nếu không đủ dữ liệu / khớp không tin cậy.
     */
    static double fitField(int fw, int fh, int gs, int gw, int gh, Lines hl, int nh, Lines vl, int stride,
                           double[] dxF, double[] dyF) {
        if (hl.count < 3) return 0;
        int N = gw * gh;
        // 1) trường dọc từ dòng chữ + đường kẻ ngang (vị trí ngang lấy đúng toạ độ mẫu)
        float[] pu = java.util.Arrays.copyOf(hl.xs, hl.n);
        fitLines(hl, gw, gh, gs, pu, dyF, true);
        // các đoạn chữ cách quãng trên cùng một dòng (vd. "NGƯỜI LẬP ... THỦ TRƯỞNG") -> một dòng, khớp lại
        if (hl.pitch > 0f && mergeLines(hl, nh, 0.3f * hl.pitch, stride)) fitLines(hl, gw, gh, gs, pu, dyF, true);
        // 2) trường ngang từ đường kẻ dọc
        if (vl.count > 0) {
            float[] pv = new float[vl.n];
            for (int i = 0; i < vl.n; i++) pv[i] = outV(dyF, gw, gh, gs, vl.xs[i], vl.ys[i]);
            fitLines(vl, gw, gh, gs, pv, dxF, false);
            // 3) khớp lại trường dọc với vị trí ngang đã hiệu chỉnh
            for (int i = 0; i < hl.n; i++) {
                float u = hl.xs[i];
                for (int it = 0; it < 2; it++) u = hl.xs[i] - (float) interp(dxF, gw, gh, gs, u, hl.cs[hl.line[i]]);
                pu[i] = u;
            }
            fitLines(hl, gw, gh, gs, pu, dyF, true);
        }
        // phần lớn mẫu bị loại: dữ liệu mâu thuẫn (không phải dòng chữ / bảng), không nắn
        if (hl.kept < 0.5f) return 0;
        // vùng xa mọi mẫu (lề trống, vùng không nhận ra dòng): trường tắt dần về 0 thay vì ngoại suy
        fade(hl, vl, gw, gh, gs, dxF, dyF);
        // giới hạn độ lớn; không gập (thu nhỏ trường nếu cần); trang đã phẳng thì bỏ qua
        float lim = 0.08f * Math.max(fw, fh);
        for (int i = 0; i < N; i++) {
            if (dyF[i] > lim) dyF[i] = lim;
            if (dyF[i] < -lim) dyF[i] = -lim;
            if (dxF[i] > lim) dxF[i] = lim;
            if (dxF[i] < -lim) dxF[i] = -lim;
        }
        double scale = 1.0;
        for (int tries = 0; tries < 3 && !foldFree(dxF, dyF, gw, gh, gs, scale); tries++) scale *= 0.5;
        if (!foldFree(dxF, dyF, gw, gh, gs, scale)) return 0;
        double mx = 0;
        for (int i = 0; i < N; i++) {
            dxF[i] *= scale;
            dyF[i] *= scale;
            double a = Math.abs(dyF[i]), b = Math.abs(dxF[i]);
            if (a > mx) mx = a;
            if (b > mx) mx = b;
        }
        return mx;
    }

    /** Số ô lưới quanh mẫu gần nhất mà trường giữ nguyên; xa hơn FADE_END ô thì bằng 0. */
    static final int FADE_START = 3, FADE_END = 8;

    /**
     * Nhân trường với hệ số theo khoảng cách (số ô, 8 hướng) từ nút tới nút gần nhất có mẫu đang được dùng:
     * <= FADE_START: 1; >= FADE_END: 0; ở giữa giảm tuyến tính.
     */
    static void fade(Lines hl, Lines vl, int gw, int gh, int gs, double[] dxF, double[] dyF) {
        int N = gw * gh;
        int[] dist = new int[N];
        int[] queue = new int[N];
        for (int i = 0; i < N; i++) dist[i] = -1;
        int tail = 0;
        for (int pass = 0; pass < 2; pass++) {
            Lines ln = pass == 0 ? hl : vl;
            for (int i = 0; i < ln.n; i++) {
                if (ln.wt[i] <= 0f) continue;
                int gx = (int) Math.floor(ln.xs[i] / gs + 0.5f), gy = (int) Math.floor(ln.ys[i] / gs + 0.5f);
                if (gx < 0) gx = 0;
                if (gx > gw - 1) gx = gw - 1;
                if (gy < 0) gy = 0;
                if (gy > gh - 1) gy = gh - 1;
                int o = gy * gw + gx;
                if (dist[o] < 0) {
                    dist[o] = 0;
                    queue[tail++] = o;
                }
            }
        }
        int head = 0;
        while (head < tail) {
            int i = queue[head++];
            int x = i % gw, y = i / gw;
            for (int dy = -1; dy <= 1; dy++) {
                int yy = y + dy;
                if (yy < 0 || yy >= gh) continue;
                for (int dx = -1; dx <= 1; dx++) {
                    int xx = x + dx;
                    if (xx < 0 || xx >= gw) continue;
                    int j = yy * gw + xx;
                    if (dist[j] >= 0) continue;
                    dist[j] = dist[i] + 1;
                    queue[tail++] = j;
                }
            }
        }
        for (int i = 0; i < N; i++) {
            int dd = dist[i];
            if (dd < 0 || dd >= FADE_END) {
                dxF[i] = 0;
                dyF[i] = 0;
            } else if (dd > FADE_START) {
                double f = (FADE_END - dd) / (double) (FADE_END - FADE_START);
                dxF[i] *= f;
                dyF[i] *= f;
            }
        }
    }

    // ================================================================== hàm phụ: làm sạch, cỡ chữ, dòng chữ

    /** Điểm được giữ: lõi nét / điểm lan tới được (bit 4), hoặc viền hơi tối nằm sát các điểm đó. */
    private static boolean keep(byte[] lq, byte[] cls, byte[] near, int i) {
        if ((cls[i] & 16) != 0) return true;
        return near[i] != 0 && (lq[i] & 255) < WEAK_Q;
    }

    private static int idx(float v, int scale, int n) {
        int i = (int) (v * scale);
        if (i < 0) return 0;
        if (i >= n) return n - 1;
        return i;
    }

    /**
     * Độ đậm phổ biến nhất (0..255) của tâm nét chữ trên trang: mốt của các điểm cực tiểu địa phương tối hơn 0,62
     * (làm mượt +-5 mức); -1 nếu quá ít (trang trắng / ảnh).
     */
    static int inkMode(byte[] lq, int w, int h) {
        int[] hist = new int[256];
        int tot = 0;
        for (int y = 1; y < h - 1; y++) {
            int off = y * w;
            for (int x = 1; x < w - 1; x++) {
                int i = off + x;
                int q = lq[i] & 255;
                if (q >= MODE_LIMIT_Q) continue;
                if (q > (lq[i - 1] & 255) || q > (lq[i + 1] & 255) || q > (lq[i - w] & 255) || q > (lq[i + w] & 255)
                        || q > (lq[i - w - 1] & 255) || q > (lq[i - w + 1] & 255) || q > (lq[i + w - 1] & 255)
                        || q > (lq[i + w + 1] & 255)) continue;
                hist[q]++;
                tot++;
            }
        }
        if (tot < 200) return -1;
        int best = -1, bi = 0;
        for (int i = 0; i < MODE_LIMIT_Q; i++) {
            int s = 0;
            for (int j = i - 5; j <= i + 5; j++) if (j >= 0 && j < MODE_LIMIT_Q) s += hist[j];
            if (s > best) {
                best = s;
                bi = i;
            }
        }
        return bi;
    }

    /**
     * Cụm nét nhạt có dạng chữ trên lưới ô d x d: thành phần liên thông 8 hướng của các ô có điểm tối hơn tc (ngưỡng hơi
     * lỏng hơn ngưỡng lõi, để vệt nếp gấp đứt quãng nối liền lại) hoặc mực màu. Cụm được tính nếu gọn (cạnh khung <=
     * maxDim điểm ảnh, cỡ chữ / từ) và không phải một vạch mảnh, thẳng, dài hơn longLine điểm ảnh (mảnh vệt nếp gấp).
     * Trả về mảng ô (1 = thuộc cụm dạng chữ).
     */
    static byte[] clusters(byte[] lq, byte[] cls, int w, int h, int tc, int d, int maxDim, float longLine) {
        int bw = (w + d - 1) / d, bh = (h + d - 1) / d;
        int nb = bw * bh;
        byte[] blk = new byte[nb];
        for (int y = 0; y < h; y++) {
            int off = y * w, boff = (y / d) * bw;
            for (int x = 0; x < w; x++) {
                if ((lq[off + x] & 255) < tc || (cls[off + x] & 1) != 0) blk[boff + x / d] = 1;
            }
        }
        byte[] keepB = new byte[nb];
        byte[] seen = new byte[nb];
        int[] queue = new int[nb];
        for (int start = 0; start < nb; start++) {
            if (blk[start] == 0 || seen[start] != 0) continue;
            int head = 0, tail = 0;
            queue[tail++] = start;
            seen[start] = 1;
            int minX = bw, maxX = -1, minY = bh, maxY = -1;
            long sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
            while (head < tail) {
                int i = queue[head++];
                int x = i % bw, y = i / bw;
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
                sx += x;
                sy += y;
                sxx += (long) x * x;
                syy += (long) y * y;
                sxy += (long) x * y;
                for (int dy = -1; dy <= 1; dy++) {
                    int yy = y + dy;
                    if (yy < 0 || yy >= bh) continue;
                    for (int dx = -1; dx <= 1; dx++) {
                        int xx = x + dx;
                        if (xx < 0 || xx >= bw) continue;
                        int j = yy * bw + xx;
                        if (blk[j] != 0 && seen[j] == 0) {
                            seen[j] = 1;
                            queue[tail++] = j;
                        }
                    }
                }
            }
            int span = Math.max(maxX - minX + 1, maxY - minY + 1);
            if (span * d > maxDim) continue;
            if (span * d > longLine) {
                // vạch mảnh thẳng: phương sai theo hướng hẹp rất nhỏ so với hướng dài (tỷ số trị riêng > 30)
                double nq = tail;
                double mx = sx / nq, my = sy / nq;
                double cxx = sxx / nq - mx * mx, cyy = syy / nq - my * my, cxy = sxy / nq - mx * my;
                double tr = cxx + cyy, det = cxx * cyy - cxy * cxy;
                double disc = Math.sqrt(Math.max(0.0, tr * tr * 0.25 - det));
                double l1 = tr * 0.5 + disc, l2 = tr * 0.5 - disc;
                if (l1 > 30.0 * Math.max(l2, 0.0833)) continue;
            }
            for (int q = 0; q < tail; q++) keepB[queue[q]] = 1;
        }
        return keepB;
    }

    /**
     * Đưa trở lại inkC các thành phần liên thông (8 hướng) của mực chỉ có màu (ink và không inkC) có khung không vượt big
     * theo ít nhất một chiều (chữ viết bút màu, nét ký); chỉ khối lớn theo cả hai chiều (con dấu) bị bỏ. Trả về true nếu
     * còn khối bị bỏ.
     */
    static boolean keepSmallColor(byte[] ink, byte[] inkC, int w, int h, float big) {
        int n = w * h;
        byte[] seen = new byte[n];
        int[] queue = new int[n];
        boolean any = false;
        for (int start = 0; start < n; start++) {
            if (ink[start] == 0 || inkC[start] != 0 || seen[start] != 0) continue;
            int head = 0, tail = 0;
            queue[tail++] = start;
            seen[start] = 1;
            int x0 = w, x1 = -1, y0 = h, y1 = -1;
            while (head < tail) {
                int i = queue[head++];
                int x = i % w, y = i / w;
                if (x < x0) x0 = x;
                if (x > x1) x1 = x;
                if (y < y0) y0 = y;
                if (y > y1) y1 = y;
                for (int dy = -1; dy <= 1; dy++) {
                    int yy = y + dy;
                    if (yy < 0 || yy >= h) continue;
                    for (int dx = -1; dx <= 1; dx++) {
                        int xx = x + dx;
                        if (xx < 0 || xx >= w) continue;
                        int j = yy * w + xx;
                        if (ink[j] != 0 && inkC[j] == 0 && seen[j] == 0) {
                            seen[j] = 1;
                            queue[tail++] = j;
                        }
                    }
                }
            }
            if (x1 - x0 + 1 > big && y1 - y0 + 1 > big) {
                any = true;
                continue;
            }
            for (int q = 0; q < tail; q++) inkC[queue[q]] = 1;
        }
        return any;
    }

    /**
     * Ô thuộc vạch mảnh, thẳng, dài hơn longLine điểm ảnh (thành phần liên thông 8 hướng của các ô blk; tỷ số trị riêng >
     * 30, như clusters). Trả về mảng ô (1 = thuộc vạch).
     */
    static byte[] lineBlocks(byte[] blk, int bw, int bh, int d, float longLine) {
        int nb = bw * bh;
        byte[] out = new byte[nb];
        byte[] seen = new byte[nb];
        int[] queue = new int[nb];
        for (int start = 0; start < nb; start++) {
            if (blk[start] == 0 || seen[start] != 0) continue;
            int head = 0, tail = 0;
            queue[tail++] = start;
            seen[start] = 1;
            int minX = bw, maxX = -1, minY = bh, maxY = -1;
            long sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
            while (head < tail) {
                int i = queue[head++];
                int x = i % bw, y = i / bw;
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
                sx += x;
                sy += y;
                sxx += (long) x * x;
                syy += (long) y * y;
                sxy += (long) x * y;
                for (int dy = -1; dy <= 1; dy++) {
                    int yy = y + dy;
                    if (yy < 0 || yy >= bh) continue;
                    for (int dx = -1; dx <= 1; dx++) {
                        int xx = x + dx;
                        if (xx < 0 || xx >= bw) continue;
                        int j = yy * bw + xx;
                        if (blk[j] != 0 && seen[j] == 0) {
                            seen[j] = 1;
                            queue[tail++] = j;
                        }
                    }
                }
            }
            int span = Math.max(maxX - minX + 1, maxY - minY + 1);
            if (span * d <= longLine) continue;
            double nq = tail;
            double mx = sx / nq, my = sy / nq;
            double cxx = sxx / nq - mx * mx, cyy = syy / nq - my * my, cxy = sxy / nq - mx * my;
            double tr = cxx + cyy, det = cxx * cyy - cxy * cxy;
            double disc = Math.sqrt(Math.max(0.0, tr * tr * 0.25 - det));
            double l1 = tr * 0.5 + disc, l2 = tr * 0.5 - disc;
            if (l1 <= 30.0 * Math.max(l2, 0.0833)) continue;
            for (int q = 0; q < tail; q++) out[queue[q]] = 1;
        }
        return out;
    }

    /**
     * Lan 8 hướng, tối đa lim bước, từ các ô có mực màu rõ (col = 2) qua các ô hơi có màu (col = 1). Trả về mảng ô
     * (khác 0 = tới được: số bước + 1, tối đa 255), null nếu không có ô mực màu rõ nào.
     */
    static byte[] colorReach(byte[] col, int bw, int bh, int lim) {
        int nb = bw * bh;
        int[] queue = null;
        byte[] out = null;
        int tail = 0;
        for (int i = 0; i < nb; i++) {
            if (col[i] != 2) continue;
            if (out == null) {
                out = new byte[nb];
                queue = new int[nb];
            }
            out[i] = 1;
            queue[tail++] = i;
        }
        if (out == null) return null;
        int head = 0;
        while (head < tail) {
            int i = queue[head++];
            int dd = out[i] & 255;
            if (dd > lim) continue;
            int x = i % bw, y = i / bw;
            for (int dy = -1; dy <= 1; dy++) {
                int yy = y + dy;
                if (yy < 0 || yy >= bh) continue;
                for (int dx = -1; dx <= 1; dx++) {
                    int xx = x + dx;
                    if (xx < 0 || xx >= bw) continue;
                    int j = yy * bw + xx;
                    if (col[j] == 0 || out[j] != 0) continue;
                    out[j] = (byte) Math.min(255, dd + 1);
                    queue[tail++] = j;
                }
            }
        }
        return out;
    }

    /**
     * Lan qua các ô có điểm hơi tối (bs >= 1), 8 hướng: từ ô lõi đậm (bs = 3) tối đa lim bước, từ ô lõi nhạt (bs = 2)
     * tối đa limFaint bước. Trả về mảng ô (1 = tới được).
     */
    /**
     * Điểm (x, y) (chỉ số i = y * w + x, ai = chỉ số ô phân tích) thuộc đường kẻ bảng của an: 1 — mặt nạ chặt, 2 — mặt nạ
     * lỏng, 0 — không. Mực màu rõ (con dấu, chữ ký đè lên đường kẻ) không tính là đường kẻ. Đường kẻ mảnh ở ảnh nhỏ nằm vắt
     * qua 2 hàng điểm ảnh (mỗi hàng chỉ nhạt): tính cả điểm sát bên tối hơn theo bề ngang nét (độ đậm hiệu dụng qe) — chỉ
     * điểm không màu, đủ tối (tối hơn tq) và thuộc nét mảnh (hai điểm cách 2 về hai phía là giấy: vệt nếp gấp rộng chạm /
     * vắt qua đường kẻ không được tính).
     */
    static int ruleKind(byte[] lq, byte[] cls, int w, int h, int x, int y, int ai, Analysis an, int tq) {
        int i = y * w + x;
        int q = lq[i] & 255;
        int f = cls[i];
        if (q >= PROTECT_Q || (f & 1) != 0) return 0;
        boolean m1 = an.rule != null && an.rule[ai] != 0, m2 = an.rule2 != null && an.rule2[ai] != 0;
        if (!m1 && !m2) return 0;
        int qe = 255;
        if (q < tq && (f & 2) == 0) {
            int qn = 255;
            boolean thin = false;
            if ((y < 2 || (lq[i - 2 * w] & 255) >= LOOSE_Q) && (y + 2 >= h || (lq[i + 2 * w] & 255) >= LOOSE_Q)) {
                thin = true;
                if (y > 0) qn = Math.min(qn, lq[i - w] & 255);
                if (y + 1 < h) qn = Math.min(qn, lq[i + w] & 255);
            }
            if ((x < 2 || (lq[i - 2] & 255) >= LOOSE_Q) && (x + 2 >= w || (lq[i + 2] & 255) >= LOOSE_Q)) {
                thin = true;
                if (x > 0) qn = Math.min(qn, lq[i - 1] & 255);
                if (x + 1 < w) qn = Math.min(qn, lq[i + 1] & 255);
            }
            if (thin) qe = 255 - Math.min(255, (255 - q) + (255 - qn));
        }
        if (m1 && (q < an.ruleQ || qe < an.ruleQE)) return 1;
        if (m2 && (q < an.ruleQ2 || qe < an.ruleQE2)) return 2;
        return 0;
    }

    /** Mặt nạ mới = m nới theo hình chữ nhật: bán kính rx theo chiều ngang, ry theo chiều dọc. */
    static byte[] dilateXY(byte[] m, int w, int h, int rx, int ry) {
        byte[] t = new byte[w * h];
        for (int y = 0; y < h; y++) {
            int off = y * w;
            int last = -(1 << 20);
            for (int x = 0; x < w; x++) {
                if (m[off + x] != 0) last = x;
                if (x - last <= rx) t[off + x] = 1;
            }
            last = 1 << 20;
            for (int x = w - 1; x >= 0; x--) {
                if (m[off + x] != 0) last = x;
                if (last - x <= rx) t[off + x] = 1;
            }
        }
        byte[] o = new byte[w * h];
        for (int x = 0; x < w; x++) {
            int last = -(1 << 20);
            for (int y = 0; y < h; y++) {
                if (t[y * w + x] != 0) last = y;
                if (y - last <= ry) o[y * w + x] = 1;
            }
            last = 1 << 20;
            for (int y = h - 1; y >= 0; y--) {
                if (t[y * w + x] != 0) last = y;
                if (last - y <= ry) o[y * w + x] = 1;
            }
        }
        return o;
    }

    static byte[] grow(byte[] bs, int bw, int bh, int lim, int limFaint) {
        int nb = bw * bh;
        byte[] out = new byte[nb];
        byte[] dist = new byte[nb];
        int[] queue = new int[nb];
        for (int pass = 0; pass < 2; pass++) {
            int src = pass == 0 ? 3 : 2;
            int lm = pass == 0 ? lim : limFaint;
            int head = 0, tail = 0;
            for (int i = 0; i < nb; i++) {
                dist[i] = 0;
                if (bs[i] == src) {
                    dist[i] = 1;
                    queue[tail++] = i;
                }
            }
            while (head < tail) {
                int i = queue[head++];
                out[i] = 1;
                int dd = dist[i] & 255;
                if (dd > lm) continue;
                int x = i % bw, y = i / bw;
                for (int dy = -1; dy <= 1; dy++) {
                    int yy = y + dy;
                    if (yy < 0 || yy >= bh) continue;
                    for (int dx = -1; dx <= 1; dx++) {
                        int xx = x + dx;
                        if (xx < 0 || xx >= bw) continue;
                        int j = yy * bw + xx;
                        if (bs[j] == 0 || dist[j] != 0) continue;
                        dist[j] = (byte) (dd + 1);
                        queue[tail++] = j;
                    }
                }
            }
        }
        return out;
    }

    /**
     * Chiều cao điển hình của ký tự (phân vị 60% chiều cao khung thành phần cỡ chữ); 0 nếu quá ít chữ. widthOut[0]: bề
     * rộng điển hình theo cùng cách (cỡ chữ khi trang xoay ngang), 0 nếu quá ít.
     */
    static float textHeight(byte[] ink, int w, int h, int[] lab, int[] queue, float[] widthOut) {
        int n = w * h;
        int[] hist = new int[h + 1];
        int[] histW = new int[w + 1];
        int cnt = 0, cntW = 0;
        for (int i = 0; i < n; i++) lab[i] = 0;
        for (int start = 0; start < n; start++) {
            if (ink[start] == 0 || lab[start] != 0) continue;
            int head = 0, tail = 0;
            queue[tail++] = start;
            lab[start] = 1;
            int minX = w, maxX = -1, minY = h, maxY = -1;
            while (head < tail) {
                int i = queue[head++];
                int x = i % w, y = i / w;
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
                for (int dy = -1; dy <= 1; dy++) {
                    int yy = y + dy;
                    if (yy < 0 || yy >= h) continue;
                    for (int dx = -1; dx <= 1; dx++) {
                        int xx = x + dx;
                        if (xx < 0 || xx >= w) continue;
                        int j = yy * w + xx;
                        if (ink[j] != 0 && lab[j] == 0) {
                            lab[j] = 1;
                            queue[tail++] = j;
                        }
                    }
                }
            }
            int ch = maxY - minY + 1, cw = maxX - minX + 1;
            if (tail >= 6 && ch >= 4 && ch <= h / 10 && cw <= 4 * ch) {
                hist[ch]++;
                cnt++;
            }
            if (tail >= 6 && cw >= 4 && cw <= w / 10 && ch <= 4 * cw) {
                histW[cw]++;
                cntW++;
            }
        }
        widthOut[0] = 0f;
        if (cntW >= 25) {
            int needW = (cntW * 6 + 9) / 10, accW = 0;
            for (int v = 0; v <= w; v++) {
                accW += histW[v];
                if (accW >= needW) {
                    widthOut[0] = v;
                    break;
                }
            }
        }
        if (cnt < 25) return 0f;
        int need = (cnt * 6 + 9) / 10, acc = 0;
        for (int v = 0; v <= h; v++) {
            acc += hist[v];
            if (acc >= need) return v;
        }
        return 0f;
    }

    /** Độ dài đoạn mực liên tục theo hàng (hr) và theo cột (vr) chứa mỗi điểm mực. */
    static void runLengths(byte[] ink, int w, int h, int[] hr, int[] vr) {
        for (int y = 0; y < h; y++) {
            int off = y * w;
            int x = 0;
            while (x < w) {
                if (ink[off + x] == 0) { x++; continue; }
                int s = x;
                while (x < w && ink[off + x] != 0) x++;
                for (int q = s; q < x; q++) hr[off + q] = x - s;
            }
        }
        for (int x = 0; x < w; x++) {
            int y = 0;
            while (y < h) {
                if (ink[y * w + x] == 0) { y++; continue; }
                int s = y;
                while (y < h && ink[y * w + x] != 0) y++;
                for (int q = s; q < y; q++) vr[q * w + x] = y - s;
            }
        }
    }

    /** Sắp xếp chèn (mảng nhỏ). */
    static void sortSmall(float[] a, int n) {
        for (int i = 1; i < n; i++) {
            float v = a[i];
            int j = i - 1;
            while (j >= 0 && a[j] > v) {
                a[j + 1] = a[j];
                j--;
            }
            a[j + 1] = v;
        }
    }

    /**
     * Dòng chữ: chia trang thành các dải dọc hẹp, tìm đỉnh của lược đồ chiếu ngang trong mỗi dải (tâm dòng chữ),
     * rồi nối đỉnh của các dải liền kề thành đường (dự đoán theo độ dốc). Trả về số dòng chữ tìm được.
     */
    static int textLines(byte[] ink, int w, int h, float hc, Lines out) {
        int sw = Math.max(8, Math.min(48, Math.round(2.5f * hc)));
        int stride = Math.max(4, sw / 2);
        int ns = (w - sw) / stride + 1;
        if (ns < 3) return 0;
        int m = Math.max(1, Math.round(hc / 3f));
        int nmsR = Math.max(2, Math.round(0.4f * hc));
        int win = 2 * m + 1;
        int minP = Math.max(1, (sw * win * win * 6 + 50) / 100);
        int[] prof = new int[h], t1 = new int[h], t2 = new int[h];
        // đỉnh: (dải, y, độ mạnh)
        int cap = 1024, np = 0;
        int[] pS = new int[cap];
        float[] pY = new float[cap];
        int[] pV = new int[cap];
        // đỉnh "mảnh": quanh đỉnh, không cột nào của dải có quá thinH điểm mực (dòng chấm, gạch chân của biểu mẫu, nét gạch
        // ngang — không có thân chữ). Vị trí đo được của nó (mép dưới lược đồ đã làm trơn) lệch khỏi chân chữ của nhãn đứng
        // trước cùng dòng ("Họ và tên: ......"): chung một đường thì bước khớp trường coi chỗ chuyển nhãn -> dòng chấm là
        // dòng bị gãy và nắn cong cả trang phẳng. Các đỉnh vẫn được nối thành một chuỗi như trước, nhưng mẫu mảnh và mẫu
        // chữ của chuỗi thành hai đường riêng (mỗi đường một vị trí đích).
        boolean[] pK = new boolean[cap];
        int thinH = Math.max(2, Math.round(0.45f * hc));
        int[] pFirst = new int[ns + 1];
        for (int s = 0; s < ns; s++) {
            pFirst[s] = np;
            int x0 = s * stride;
            for (int y = 0; y < h; y++) {
                int c = 0;
                int off = y * w + x0;
                for (int x = 0; x < sw; x++) if (ink[off + x] != 0) c++;
                prof[y] = c;
            }
            boxSum(prof, t1, h, m);
            boxSum(t1, t2, h, m);
            for (int y = 1; y < h - 1; y++) {
                int v = t2[y];
                if (v < minP || v <= t2[y - 1] || v < t2[y + 1]) continue;
                boolean top = true;
                for (int q = Math.max(0, y - nmsR); q <= Math.min(h - 1, y + nmsR) && top; q++) {
                    if (t2[q] > v || (t2[q] == v && q < y)) top = false;
                }
                if (!top) continue;
                // vị trí dòng = mép dưới của dải chữ (lược đồ giảm còn nửa đỉnh, gần chân chữ): ổn định hơn vị trí
                // cực đại với chữ to (nét ngang / dấu thanh tạo nhiều đỉnh phụ); không tới được nửa đỉnh thì lấy đỉnh
                float cy = y;
                int half = v / 2;
                for (int q = y + 1; q < h; q++) {
                    if (t2[q] > t2[q - 1]) break;
                    if (t2[q] <= half) {
                        cy = q - 1 + (t2[q - 1] - half) / (float) (t2[q - 1] - t2[q]);
                        break;
                    }
                }
                if (np == cap) {
                    cap *= 2;
                    pS = java.util.Arrays.copyOf(pS, cap);
                    pY = java.util.Arrays.copyOf(pY, cap);
                    pV = java.util.Arrays.copyOf(pV, cap);
                    pK = java.util.Arrays.copyOf(pK, cap);
                }
                boolean thin = true;
                int ya = Math.max(0, y - 2 * m), yb = Math.min(h - 1, y + 2 * m);
                for (int x = 0; x < sw && thin; x++) {
                    int c = 0;
                    for (int q = ya; q <= yb; q++) if (ink[q * w + x0 + x] != 0) c++;
                    if (c > thinH) thin = false;
                }
                pS[np] = s;
                pY[np] = cy;
                pV[np] = v;
                pK[np] = thin;
                np++;
            }
        }
        pFirst[ns] = np;
        // khoảng cách dòng: trung vị khoảng cách giữa hai đỉnh kề nhau trong cùng dải
        int[] dh = new int[h + 1];
        int dc = 0;
        for (int i = 0; i + 1 < np; i++) {
            if (pS[i + 1] != pS[i]) continue;
            float d = pY[i + 1] - pY[i];
            if (d < hc || d > 5f * hc) continue;
            dh[(int) (d + 0.5f)]++;
            dc++;
        }
        float pitch = 1.8f * hc;
        if (dc >= 10) {
            int acc = 0;
            for (int v = 0; v <= h; v++) {
                acc += dh[v];
                if (acc * 2 >= dc) { pitch = v; break; }
            }
        }
        out.pitch = pitch;
        // dung sai nối đỉnh: nhỏ hơn khoảng cách tới hàng dấu thanh của chữ to (tránh nối nhầm zíc zắc)
        float tol = Math.min(0.35f * pitch, 0.7f * hc);
        // nối đỉnh thành dòng: dòng đang mở = (x cuối, y cuối, độ dốc, dải cuối)
        int[] act = new int[np + 1];
        float[] ax = new float[np + 1], ay = new float[np + 1], asl = new float[np + 1];
        int[] aLast = new int[np + 1];
        int[] aLine = new int[np + 1];
        int[] aCnt = new int[np + 1];
        int na = 0;
        // mẫu tạm của từng dòng (theo chỉ số dòng tạm), chỉ đưa vào out nếu đủ dài
        int[] sLine = new int[np];
        float[] sX = new float[np], sY = new float[np];
        boolean[] sK = new boolean[np];
        int nsamp = 0;
        int nTmp = 0;
        long[] keys = new long[64];
        boolean[] usedA = new boolean[np + 1];
        boolean[] usedP = new boolean[np + 1];
        for (int s = 0; s < ns; s++) {
            float xc = s * stride + (sw - 1) / 2f;
            int p0 = pFirst[s], p1 = pFirst[s + 1];
            // ghép cặp (dòng đang mở, đỉnh) theo sai lệch dự đoán tăng dần
            int nk = 0;
            for (int a = 0; a < na; a++) {
                int li = act[a];
                if (s - aLast[li] > 3) continue;
                float pred = ay[li] + asl[li] * (xc - ax[li]);
                for (int p = p0; p < p1; p++) {
                    float d = Math.abs(pY[p] - pred);
                    if (d > tol) continue;
                    if (nk == keys.length) keys = java.util.Arrays.copyOf(keys, nk * 2);
                    keys[nk++] = ((long) (int) (d * 1024f) << 40) | ((long) a << 20) | (p - p0);
                }
            }
            java.util.Arrays.sort(keys, 0, nk);
            for (int a = 0; a < na; a++) usedA[a] = false;
            for (int p = p0; p < p1; p++) usedP[p - p0] = false;
            for (int q = 0; q < nk; q++) {
                int a = (int) ((keys[q] >> 20) & 0xFFFFF), p = (int) (keys[q] & 0xFFFFF);
                if (usedA[a] || usedP[p]) continue;
                usedA[a] = true;
                usedP[p] = true;
                int li = act[a];
                float y = pY[p0 + p];
                float sl = (y - ay[li]) / (xc - ax[li]);
                if (aCnt[li] > 1) sl = 0.5f * asl[li] + 0.5f * sl;
                if (sl > 0.5f) sl = 0.5f;
                if (sl < -0.5f) sl = -0.5f;
                asl[li] = sl;
                ax[li] = xc;
                ay[li] = y;
                aLast[li] = s;
                aCnt[li]++;
                sLine[nsamp] = aLine[li];
                sX[nsamp] = xc;
                sY[nsamp] = y;
                sK[nsamp] = pK[p0 + p];
                nsamp++;
            }
            for (int p = p0; p < p1; p++) {
                if (usedP[p - p0]) continue;
                int li = na;
                act[na++] = li;
                ax[li] = xc;
                ay[li] = pY[p];
                asl[li] = 0f;
                aLast[li] = s;
                aCnt[li] = 1;
                aLine[li] = nTmp++;
                sLine[nsamp] = aLine[li];
                sX[nsamp] = xc;
                sY[nsamp] = pY[p];
                sK[nsamp] = pK[p];
                nsamp++;
            }
        }
        // mỗi chuỗi: mẫu chữ và mẫu mảnh thành hai đường riêng; giữ đường có >= 3 mẫu, đánh lại chỉ số
        int[] cnt = new int[nTmp], cntK = new int[nTmp];
        for (int i = 0; i < nsamp; i++) {
            if (sK[i]) cntK[sLine[i]]++;
            else cnt[sLine[i]]++;
        }
        int[] map = new int[nTmp], mapK = new int[nTmp];
        int lines = 0;
        for (int t = 0; t < nTmp; t++) {
            map[t] = -1;
            mapK[t] = -1;
            if (cnt[t] >= 3) {
                map[t] = out.newLine(false);
                lines++;
            }
            if (cntK[t] >= 3) {
                mapK[t] = out.newLine(true);
                lines++;
            }
        }
        for (int i = 0; i < nsamp; i++) {
            int t = sK[i] ? mapK[sLine[i]] : map[sLine[i]];
            if (t >= 0) out.add(t, sX[i], sY[i], 1f);
        }
        return lines;
    }

    /**
     * Điểm "giống dòng chữ" của tập đường: số mẫu trung bình mỗi đường chia cho độ gồ ghề (trung bình |sai phân bậc hai|
     * của vị trí dọc theo từng đường, tối thiểu 0,05). Hướng đúng của trang cho đường dài và mượt; 0 nếu không đủ mẫu.
     */
    static double lineScore(Lines ln) {
        if (ln.count == 0 || ln.n == 0) return 0;
        float[] p1 = new float[ln.count], p2 = new float[ln.count];
        int[] seen = new int[ln.count];
        double sum = 0;
        int rc = 0;
        for (int i = 0; i < ln.n; i++) {
            int j = ln.line[i];
            float y = ln.ys[i];
            if (seen[j] >= 2) {
                sum += Math.abs(y - 2f * p1[j] + p2[j]);
                rc++;
            }
            p2[j] = p1[j];
            p1[j] = y;
            seen[j]++;
        }
        if (rc == 0) return 0;
        return ((double) ln.n / ln.count) / Math.max(0.05, sum / rc);
    }

    /** Tổng trượt cửa sổ [i - r, i + r] (ngoài mảng = 0). */
    static void boxSum(int[] a, int[] o, int n, int r) {
        int s = 0;
        for (int i = 0; i <= r && i < n; i++) s += a[i];
        for (int i = 0; i < n; i++) {
            o[i] = s;
            int out = i - r, in = i + r + 1;
            if (out >= 0) s -= a[out];
            if (in < n) s += a[in];
        }
    }

    // ------------------------------------------------------------------ khớp trường trên lưới

    /** Tập mẫu của các đường (dòng chữ / đường kẻ): mẫu i thuộc đường line[i], toạ độ (xs, ys), trọng số wt. */
    static final class Lines {
        int count;
        int n;
        int[] line = new int[256];
        float[] xs = new float[256], ys = new float[256], wt = new float[256];
        /** Vị trí đích (hằng số) của từng đường sau khi khớp. */
        float[] cs;
        /** Khoảng cách dòng chữ (điểm ảnh phân tích). */
        float pitch;
        /** Tỷ lệ trọng số mẫu còn được dùng sau lần khớp gần nhất. */
        float kept = 1f;
        /**
         * Đường "mảnh": các mẫu của nó đo theo dòng chấm / gạch chân của biểu mẫu (xem textLines), thấp hơn vị trí đo theo
         * chân chữ — không gộp (mergeLines) với đoạn dòng chữ thường nằm cùng hàng.
         */
        boolean[] thin = new boolean[32];

        int newLine() {
            return newLine(false);
        }

        int newLine(boolean thinLine) {
            if (count == thin.length) thin = java.util.Arrays.copyOf(thin, count * 2);
            thin[count] = thinLine;
            return count++;
        }

        void add(int ln, float x, float y, float weight) {
            if (n == line.length) {
                int m = n * 2;
                line = java.util.Arrays.copyOf(line, m);
                xs = java.util.Arrays.copyOf(xs, m);
                ys = java.util.Arrays.copyOf(ys, m);
                wt = java.util.Arrays.copyOf(wt, m);
            }
            line[n] = ln;
            xs[n] = x;
            ys[n] = y;
            wt[n] = weight;
            n++;
        }

        /** Thêm toàn bộ mẫu của o (đánh lại chỉ số đường nối tiếp); swap: đổi x <-> y (ảnh chuyển vị). */
        void append(Lines o, boolean swap) {
            int base = count;
            for (int i = 0; i < o.n; i++) add(base + o.line[i], swap ? o.ys[i] : o.xs[i], swap ? o.xs[i] : o.ys[i], o.wt[i]);
            for (int j = 0; j < o.count; j++) newLine(o.thin[j]);
        }
    }

    /** Giá trị trường D (lưới gw x gh, bước gs) tại (u, v), nội suy song tuyến tính, ngoài lưới lấy nút biên. */
    static double interp(double[] D, int gw, int gh, float gs, float u, float v) {
        float fu = u / gs, fv = v / gs;
        int i0 = (int) Math.floor(fu), j0 = (int) Math.floor(fv);
        float tu = fu - i0, tv = fv - j0;
        if (i0 < 0) { i0 = 0; tu = 0f; }
        if (i0 > gw - 2) { i0 = gw - 2; tu = 1f; }
        if (j0 < 0) { j0 = 0; tv = 0f; }
        if (j0 > gh - 2) { j0 = gh - 2; tv = 1f; }
        int n = j0 * gw + i0;
        double a = D[n] * (1 - tu) + D[n + 1] * tu;
        double b = D[n + gw] * (1 - tu) + D[n + gw + 1] * tu;
        return a * (1 - tv) + b * tv;
    }

    /** Toạ độ dọc trên ảnh ra của điểm (x, y) ảnh vào theo trường dọc dyF: v + dy(x, v) = y (lặp điểm bất động). */
    static float outV(double[] dyF, int gw, int gh, float gs, float x, float y) {
        float v = y;
        for (int it = 0; it < 3; it++) v = y - (float) interp(dyF, gw, gh, gs, x, v);
        return v;
    }

    /**
     * Khớp trường một chiều D trên lưới cho tập đường lines: với mẫu i của đường j,
     * D(pu, pv) + c[j] = toạ độ quan sát (ys nếu horiz, xs nếu không). Vị trí trên ảnh ra: đường ngang (horiz) có
     * pu = pos[i] (truyền vào), pv = c[j]; đường dọc có pu = c[j], pv = pos[i]. Lặp 3 lần (cập nhật vị trí, loại
     * mẫu lệch). Kết quả: D (đã khởi đầu từ giá trị truyền vào) và lines.cs.
     */
    static void fitLines(Lines ln, int gw, int gh, int gs, float[] pos, double[] D, boolean horiz) {
        int n = ln.n, nl = ln.count;
        float[] obs = horiz ? ln.ys : ln.xs;
        float[] wt = new float[n];
        System.arraycopy(ln.wt, 0, wt, 0, n);
        double[] c = new double[nl];
        float[] pu = new float[n], pv = new float[n];
        // khởi đầu: hằng số của đường = trung bình (quan sát - D)
        meanOffsets(ln, D, gw, gh, gs, pos, obs, wt, c, horiz);
        for (int outer = 0; outer < 3; outer++) {
            for (int i = 0; i < n; i++) {
                if (horiz) {
                    pu[i] = pos[i];
                    pv[i] = (float) c[ln.line[i]];
                } else {
                    pu[i] = (float) c[ln.line[i]];
                    pv[i] = pos[i];
                }
            }
            solve(gw, gh, gs, nl, ln.line, pu, pv, obs, wt, n, D, c);
            if (outer == 2) break;
            // loại mẫu lệch nhiều (dò nhầm, chữ to / hình): ngưỡng theo trung vị độ lệch tuyệt đối
            float[] res = new float[n];
            int m = 0;
            for (int i = 0; i < n; i++) {
                if (wt[i] <= 0f) continue;
                double e = interp(D, gw, gh, gs, pu[i], pv[i]) + c[ln.line[i]] - obs[i];
                res[m++] = (float) Math.abs(e);
            }
            if (m == 0) break;
            float[] sorted = java.util.Arrays.copyOf(res, m);
            java.util.Arrays.sort(sorted);
            float med = sorted[m / 2];
            float thr = Math.max(1.0f, 5f * med);
            double[] se = new double[nl];
            int[] cnt = new int[nl];
            for (int i = 0; i < n; i++) {
                if (wt[i] <= 0f) continue;
                double e = interp(D, gw, gh, gs, pu[i], pv[i]) + c[ln.line[i]] - obs[i];
                if (Math.abs(e) > thr) {
                    wt[i] = 0f;
                } else {
                    se[ln.line[i]] += e * e;
                    cnt[ln.line[i]]++;
                }
            }
            // loại cả đường không thể làm thẳng nhất quán (con dấu, chữ ký, hình vẽ, nối nhầm): sai số trung bình lớn
            float[] rms = new float[nl];
            int nr = 0;
            for (int j = 0; j < nl; j++) {
                if (cnt[j] >= 3) rms[nr++] = (float) Math.sqrt(se[j] / cnt[j]);
            }
            if (nr == 0) break;
            java.util.Arrays.sort(rms, 0, nr);
            float lim = Math.max(LINE_LIM, 3f * rms[nr / 2]);
            for (int i = 0; i < n; i++) {
                int j = ln.line[i];
                if (cnt[j] < 3 || Math.sqrt(se[j] / cnt[j]) > lim) wt[i] = 0f;
            }
        }
        ln.cs = new float[nl];
        for (int j = 0; j < nl; j++) ln.cs[j] = (float) c[j];
        double w0 = 0, w1 = 0;
        for (int i = 0; i < n; i++) {
            w0 += ln.wt[i];
            w1 += wt[i];
        }
        ln.kept = w0 > 0 ? (float) (w1 / w0) : 0f;
    }

    static void meanOffsets(Lines ln, double[] D, int gw, int gh, int gs, float[] pos, float[] obs, float[] wt,
                            double[] c, boolean horiz) {
        int nl = ln.count;
        double[] sw = new double[nl];
        for (int j = 0; j < nl; j++) c[j] = 0;
        for (int i = 0; i < ln.n; i++) {
            int j = ln.line[i];
            c[j] += obs[i] * (double) wt[i];
            sw[j] += wt[i];
        }
        for (int j = 0; j < nl; j++) c[j] = sw[j] > 0 ? c[j] / sw[j] : 0;
        // trừ D tại vị trí xấp xỉ
        double[] s2 = new double[nl];
        for (int i = 0; i < ln.n; i++) {
            int j = ln.line[i];
            float u = horiz ? pos[i] : (float) c[j], v = horiz ? (float) c[j] : pos[i];
            s2[j] += (obs[i] - interp(D, gw, gh, gs, u, v)) * wt[i];
        }
        for (int j = 0; j < nl; j++) c[j] = sw[j] > 0 ? s2[j] / sw[j] : c[j];
    }

    /**
     * Gộp các đoạn dòng chữ (chỉ số >= first) nằm trên cùng một dòng nhưng cách quãng xa: vị trí đích sau khi khớp
     * chênh nhau <= tol và không chồng nhau theo chiều ngang (cho phép chồng <= overlap). Trả về true nếu có gộp.
     */
    static boolean mergeLines(Lines ln, int first, float tol, float overlap) {
        int nl = ln.count;
        if (ln.cs == null || nl - first < 2) return false;
        float[] x0 = new float[nl], x1 = new float[nl];
        for (int j = 0; j < nl; j++) {
            x0[j] = Float.MAX_VALUE;
            x1[j] = -Float.MAX_VALUE;
        }
        for (int i = 0; i < ln.n; i++) {
            int j = ln.line[i];
            if (ln.xs[i] < x0[j]) x0[j] = ln.xs[i];
            if (ln.xs[i] > x1[j]) x1[j] = ln.xs[i];
        }
        int[] root = new int[nl];
        for (int j = 0; j < nl; j++) root[j] = j;
        boolean any = false;
        for (int a = first; a < nl; a++) {
            if (x1[a] < x0[a]) continue;
            for (int b = a + 1; b < nl; b++) {
                if (x1[b] < x0[b] || root[a] == root[b]) continue;
                if (ln.thin[a] != ln.thin[b]) continue;
                if (Math.abs(ln.cs[a] - ln.cs[b]) > tol) continue;
                int ra = root[a], rb = root[b];
                boolean ok = true;
                for (int p = first; p < nl && ok; p++) {
                    if (root[p] != ra) continue;
                    for (int q = first; q < nl && ok; q++) {
                        if (root[q] != rb) continue;
                        if (Math.abs(ln.cs[p] - ln.cs[q]) > tol) ok = false;
                        else if (Math.min(x1[p], x1[q]) - Math.max(x0[p], x0[q]) > overlap) ok = false;
                    }
                }
                if (!ok) continue;
                for (int q = first; q < nl; q++) if (root[q] == rb) root[q] = ra;
                any = true;
            }
        }
        if (!any) return false;
        // đánh lại chỉ số liên tiếp theo thứ tự xuất hiện
        int[] map = new int[nl];
        for (int j = 0; j < nl; j++) map[j] = -1;
        int m = 0;
        for (int j = 0; j < nl; j++) {
            int r = root[j];
            if (map[r] < 0) {
                map[r] = m;
                // (mọi đường của một nhóm cùng loại; m <= j nên chưa ghi đè cờ nào còn phải đọc)
                ln.thin[m] = ln.thin[j];
                m++;
            }
        }
        for (int i = 0; i < ln.n; i++) ln.line[i] = map[root[ln.line[i]]];
        ln.count = m;
        return true;
    }

    /**
     * Giải bình phương tối thiểu có điều chuẩn bằng gradient liên hợp, ẩn z = [D (gw*gh nút); c (nl hằng số)]:
     * min sum wt*(B D + c[line] - obs)^2 + LAMBDA_BEND*|uốn D|^2 + LAMBDA_STRETCH*|grad D|^2 + MU*|D|^2.
     */
    static void solve(int gw, int gh, float gs, int nl, int[] line, float[] pu, float[] pv, float[] obs, float[] wt,
                      int n, double[] D, double[] c) {
        int N = gw * gh;
        int Z = N + nl;
        int[] nd = new int[n];
        double[] w00 = new double[n], w10 = new double[n], w01 = new double[n], w11 = new double[n];
        for (int i = 0; i < n; i++) {
            float fu = pu[i] / gs, fv = pv[i] / gs;
            int i0 = (int) Math.floor(fu), j0 = (int) Math.floor(fv);
            float tu = fu - i0, tv = fv - j0;
            if (i0 < 0) { i0 = 0; tu = 0f; }
            if (i0 > gw - 2) { i0 = gw - 2; tu = 1f; }
            if (j0 < 0) { j0 = 0; tv = 0f; }
            if (j0 > gh - 2) { j0 = gh - 2; tv = 1f; }
            nd[i] = j0 * gw + i0;
            w00[i] = (1.0 - tu) * (1.0 - tv);
            w10[i] = tu * (1.0 - tv);
            w01[i] = (1.0 - tu) * tv;
            w11[i] = tu * (double) tv;
        }
        double[] z = new double[Z], b = new double[Z], r = new double[Z], p = new double[Z], q = new double[Z];
        System.arraycopy(D, 0, z, 0, N);
        System.arraycopy(c, 0, z, N, nl);
        for (int i = 0; i < n; i++) {
            if (wt[i] <= 0f) continue;
            double o = obs[i] * (double) wt[i];
            int a = nd[i];
            b[a] += w00[i] * o;
            b[a + 1] += w10[i] * o;
            b[a + gw] += w01[i] * o;
            b[a + gw + 1] += w11[i] * o;
            b[N + line[i]] += o;
        }
        mul(z, q, gw, gh, nl, line, nd, w00, w10, w01, w11, wt, n);
        double rr = 0, bb = 0;
        for (int i = 0; i < Z; i++) {
            r[i] = b[i] - q[i];
            p[i] = r[i];
            rr += r[i] * r[i];
            bb += b[i] * b[i];
        }
        double tol = bb * 1e-14;
        for (int it = 0; it < CG_ITERS && rr > tol; it++) {
            mul(p, q, gw, gh, nl, line, nd, w00, w10, w01, w11, wt, n);
            double pq = 0;
            for (int i = 0; i < Z; i++) pq += p[i] * q[i];
            if (!(pq > 0)) break;
            double alpha = rr / pq;
            double rn = 0;
            for (int i = 0; i < Z; i++) {
                z[i] += alpha * p[i];
                r[i] -= alpha * q[i];
                rn += r[i] * r[i];
            }
            double beta = rn / rr;
            rr = rn;
            for (int i = 0; i < Z; i++) p[i] = r[i] + beta * p[i];
        }
        System.arraycopy(z, 0, D, 0, N);
        System.arraycopy(z, N, c, 0, nl);
    }

    /** q = A z (ma trận chuẩn của bài toán bình phương tối thiểu trong solve). */
    static void mul(double[] z, double[] q, int gw, int gh, int nl, int[] line, int[] nd, double[] w00, double[] w10,
                    double[] w01, double[] w11, float[] wt, int n) {
        int N = gw * gh;
        int Z = N + nl;
        for (int i = 0; i < Z; i++) q[i] = 0;
        for (int i = 0; i < n; i++) {
            if (wt[i] <= 0f) continue;
            int a = nd[i];
            double s = w00[i] * z[a] + w10[i] * z[a + 1] + w01[i] * z[a + gw] + w11[i] * z[a + gw + 1] + z[N + line[i]];
            s *= wt[i];
            q[a] += w00[i] * s;
            q[a + 1] += w10[i] * s;
            q[a + gw] += w01[i] * s;
            q[a + gw + 1] += w11[i] * s;
            q[N + line[i]] += s;
        }
        double lb = LAMBDA_BEND, ls = LAMBDA_STRETCH;
        for (int j = 0; j < gh; j++) {
            int o = j * gw;
            for (int i = 1; i + 1 < gw; i++) {
                double t = (z[o + i - 1] - 2 * z[o + i] + z[o + i + 1]) * lb;
                q[o + i - 1] += t;
                q[o + i] -= 2 * t;
                q[o + i + 1] += t;
            }
            for (int i = 0; i + 1 < gw; i++) {
                double t = (z[o + i + 1] - z[o + i]) * ls;
                q[o + i] -= t;
                q[o + i + 1] += t;
            }
        }
        for (int j = 1; j + 1 < gh; j++) {
            for (int i = 0; i < gw; i++) {
                int o = j * gw + i;
                double t = (z[o - gw] - 2 * z[o] + z[o + gw]) * lb;
                q[o - gw] += t;
                q[o] -= 2 * t;
                q[o + gw] += t;
            }
        }
        for (int j = 0; j + 1 < gh; j++) {
            for (int i = 0; i < gw; i++) {
                int o = j * gw + i;
                double t = (z[o + gw] - z[o]) * ls;
                q[o] -= t;
                q[o + gw] += t;
            }
        }
        for (int j = 0; j + 1 < gh; j++) {
            for (int i = 0; i + 1 < gw; i++) {
                int o = j * gw + i;
                double t = (z[o] - z[o + 1] - z[o + gw] + z[o + gw + 1]) * (2 * lb);
                q[o] += t;
                q[o + 1] -= t;
                q[o + gw] -= t;
                q[o + gw + 1] += t;
            }
        }
        for (int i = 0; i < N; i++) q[i] += MU * z[i];
        for (int j = 0; j < nl; j++) q[N + j] += 1e-9 * z[N + j];
    }

    /** Ánh xạ (u, v) -> (u + s*dx, v + s*dy) không gập: định thức Jacobi trên mọi ô lưới trong [0,5; 2]. */
    static boolean foldFree(double[] dx, double[] dy, int gw, int gh, int gs, double s) {
        for (int j = 0; j + 1 < gh; j++) {
            for (int i = 0; i + 1 < gw; i++) {
                int o = j * gw + i;
                double xu = (dx[o + 1] - dx[o]) * s / gs, xv = (dx[o + gw] - dx[o]) * s / gs;
                double yu = (dy[o + 1] - dy[o]) * s / gs, yv = (dy[o + gw] - dy[o]) * s / gs;
                double det = (1 + xu) * (1 + yv) - xv * yu;
                if (det < 0.5 || det > 2.0) return false;
            }
        }
        return true;
    }

    // ================================================================== nắn ảnh

    /** Nắn ảnh theo trường f (song tuyến tính, điểm lấy mẫu ngoài ảnh = trắng). */
    public static void remap(int[] px, int w, int h, Field f) {
        remap(px, w, h, f, null);
    }

    /**
     * mask (khác null, w x h): nắn cùng trường — điểm ra nhận mức lớn nhất của bốn điểm vào dùng để nội suy (trọng số khác
     * 0); ngoài ảnh = 0.
     */
    static void remap(int[] px, int w, int h, Field f, byte[] mask) {
        if (px == null || f == null || f.dx == null || f.dy == null || w < 2 || h < 2 || px.length < w * h) return;
        int gw = f.gw, gh = f.gh;
        if (gw < 2 || gh < 2 || f.dx.length < gw * gh || f.dy.length < gw * gh || !(f.step > 0f)) return;
        if (mask != null && mask.length < w * h) mask = null;
        int[] src = px.clone();
        byte[] msrc = mask != null ? mask.clone() : null;
        float[] rdx = new float[gw], rdy = new float[gw];
        float inv = 1f / f.step;
        for (int v = 0; v < h; v++) {
            float fv = (v - f.ox) * inv;
            int j0 = (int) Math.floor(fv);
            float tv = fv - j0;
            if (j0 < 0) { j0 = 0; tv = 0f; }
            if (j0 > gh - 2) { j0 = gh - 2; tv = 1f; }
            int o0 = j0 * gw, o1 = o0 + gw;
            for (int i = 0; i < gw; i++) {
                rdx[i] = f.dx[o0 + i] * (1f - tv) + f.dx[o1 + i] * tv;
                rdy[i] = f.dy[o0 + i] * (1f - tv) + f.dy[o1 + i] * tv;
            }
            int off = v * w;
            for (int u = 0; u < w; u++) {
                float fu = (u - f.ox) * inv;
                int i0 = (int) Math.floor(fu);
                float tu = fu - i0;
                if (i0 < 0) { i0 = 0; tu = 0f; }
                if (i0 > gw - 2) { i0 = gw - 2; tu = 1f; }
                float sx = u + (rdx[i0] * (1f - tu) + rdx[i0 + 1] * tu);
                float sy = v + (rdy[i0] * (1f - tu) + rdy[i0 + 1] * tu);
                px[off + u] = sample(src, w, h, sx, sy);
                if (msrc != null) mask[off + u] = sampleMask(msrc, w, h, sx, sy);
            }
        }
    }

    /** Lấy mẫu song tuyến tính (trọng số 8 bit), ngoài ảnh = trắng. */
    static int sample(int[] src, int w, int h, float sx, float sy) {
        if (!(sx > -1f && sy > -1f && sx < w && sy < h)) return 0xFFFFFFFF;
        int x0 = (int) Math.floor(sx), y0 = (int) Math.floor(sy);
        int ax = (int) ((sx - x0) * 256f), ay = (int) ((sy - y0) * 256f);
        if (ax > 256) ax = 256;
        if (ay > 256) ay = 256;
        int c00 = pick(src, w, h, x0, y0), c10 = pick(src, w, h, x0 + 1, y0);
        int c01 = pick(src, w, h, x0, y0 + 1), c11 = pick(src, w, h, x0 + 1, y0 + 1);
        int out = 0xFF000000;
        for (int sh = 16; sh >= 0; sh -= 8) {
            int a = (c00 >> sh) & 255, b = (c10 >> sh) & 255, c = (c01 >> sh) & 255, d = (c11 >> sh) & 255;
            int top = a * (256 - ax) + b * ax, bot = c * (256 - ax) + d * ax;
            int v = (top * (256 - ay) + bot * ay + 32768) >> 16;
            out |= v << sh;
        }
        return out;
    }

    /** Mặt nạ tại điểm lấy mẫu (sx, sy): mức lớn nhất trong bốn điểm có trọng số nội suy khác 0; ngoài ảnh = 0. */
    static byte sampleMask(byte[] m, int w, int h, float sx, float sy) {
        if (!(sx > -1f && sy > -1f && sx < w && sy < h)) return 0;
        int x0 = (int) Math.floor(sx), y0 = (int) Math.floor(sy);
        int ax = (int) ((sx - x0) * 256f), ay = (int) ((sy - y0) * 256f);
        int x1 = ax > 0 ? x0 + 1 : x0, y1 = ay > 0 ? y0 + 1 : y0;
        byte best = 0;
        for (int yy = y0; yy <= y1; yy++) {
            if (yy < 0 || yy >= h) continue;
            for (int xx = x0; xx <= x1; xx++) {
                if (xx >= 0 && xx < w && m[yy * w + xx] > best) best = m[yy * w + xx];
            }
        }
        return best;
    }

    private static int pick(int[] src, int w, int h, int x, int y) {
        if (x < 0 || y < 0 || x >= w || y >= h) return 0xFFFFFFFF;
        return src[y * w + x];
    }
}
