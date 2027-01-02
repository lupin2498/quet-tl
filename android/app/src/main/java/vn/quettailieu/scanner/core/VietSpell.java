package vn.quettailieu.scanner.core;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;

/**
 * Sửa lỗi chính tả tiếng Việt trong chữ do bộ nhận dạng trả về (ML Kit / Vision đọc sai dấu: "chãt" -> "chất",
 * "khong" -> "không", "Sõ" -> "Số", "thlét" -> "thiết", "Iớn" -> "lớn", "iCông" -> "Công", "2O26" -> "2026"...).
 *
 * Mô hình kênh nhiễu trên từng âm tiết, giải mã cả dòng một lúc (Viterbi):
 *  - ứng viên: các âm tiết của từ điển cùng chữ cái gốc (bỏ dấu, đ -> d) với chữ đọc được, cùng các biến thể nhầm chữ
 *    hay gặp của bộ nhận dạng (I/l đầu từ, l -> i, m <-> n, ô -> ê sau i, r / n -> ư, ký tự rác trước chữ hoa, chữ hoa
 *    / thường lẫn lộn, 0 -> o; âm tiết sai chính tả thì thêm bớt một chữ cái / thêm âm cuối);
 *  - chi phí (số nguyên, -100 log10 xác suất): tần suất âm tiết + chi phí kênh (mất / nhầm dấu thanh, dấu mũ, dấu râu,
 *    gạch đ; dấu chồng nhau như "ấ" hay bị đọc mất một dấu hoặc gộp thành một dấu khác) - thưởng cặp âm tiết là từ ghép
 *    của từ điển - thưởng âm tiết đã xuất hiện ở chỗ khác trên cùng trang (bảng có các hàng lặp lại);
 *  - thận trọng: âm tiết đọc được đã có trong từ điển chỉ bị đổi khi phương án khác hơn hẳn VÀ có ngữ cảnh ủng hộ (từ ghép
 *    với âm tiết bên cạnh / có ở chỗ khác trên trang) hoặc âm tiết đọc được rất hiếm; từ không phải tiếng Việt (mã hàng,
 *    chữ viết tắt, tiếng nước ngoài, công thức) và số giữ nguyên (trừ I / l / O lẫn trong số: "I4" -> "14");
 *  - tên riêng / địa danh ngoài từ điển ("Đắk Lắk", "Bắc Kạn", "Krông Pắc", "Ia Grai", "H'Hen Niê") trông y như chữ đọc
 *    sai: phương án phỏng đoán (bớt / thêm chữ cái, từ viết hoa đứng ở vị trí tên riêng... — speculative()) chỉ được chọn
 *    khi là từ ghép với âm tiết chắc chắn bên cạnh; văn bản không dấu (skipUnaccented) để nguyên, không thêm dấu.
 * Giữ nguyên dấu câu, kiểu chữ hoa / thường; sửa lại kết quả đã sửa không đổi gì thêm.
 * Dữ liệu (âm tiết + tần suất, cặp âm tiết của từ ghép): assets/vispell.txt, sinh bằng tests/tools/gen_viet_spell.py.
 * Java thuần, không phụ thuộc Android; chỉ số học số nguyên, sắp xếp có thứ tự toàn phần -> bản Swift
 * (ios/Sources/VietSpell.swift, port 1-1) cho kết quả trùng từng ký tự.
 */
public final class VietSpell {

    // ================================================================== bảng chữ cái

    /** Nguyên âm tiếng Việt: 12 họ (chữ gốc + dấu phụ), mỗi họ 6 thanh: ngang, huyền, sắc, hỏi, ngã, nặng. */
    static final String[] FAM_LO = {"aàáảãạ", "ăằắẳẵặ", "âầấẩẫậ", "eèéẻẽẹ", "êềếểễệ", "iìíỉĩị", "oòóỏõọ", "ôồốổỗộ",
            "ơờớởỡợ", "uùúủũụ", "ưừứửữự", "yỳýỷỹỵ"};
    static final String[] FAM_UP = {"AÀÁẢÃẠ", "ĂẰẮẲẴẶ", "ÂẦẤẨẪẬ", "EÈÉẺẼẸ", "ÊỀẾỂỄỆ", "IÌÍỈĨỊ", "OÒÓỎÕỌ", "ÔỒỐỔỖỘ",
            "ƠỜỚỞỠỢ", "UÙÚỦŨỤ", "ƯỪỨỬỮỰ", "YỲÝỶỸỴ"};
    static final String FAM_BASE = "aaaeeiooouuy";
    /** Dấu phụ: 0 không, 1 trăng (ă), 2 mũ (â ê ô), 3 râu (ơ ư), 4 gạch (đ). */
    static final int[] FAM_MOD = {0, 1, 2, 0, 2, 0, 0, 2, 3, 0, 3, 0};
    /**
     * Chữ Latinh có dấu KHÔNG thuộc tiếng Việt mà bộ nhận dạng trả về thay cho chữ có dấu tiếng Việt ("Tön", "Må", "Öng",
     * "bāng"): coi là chữ gốc tương ứng, dấu chưa biết (thêm chi phí FOREIGN).
     */
    static final String FOREIGN_LO = "äåāąǎçćčĉċďëēėęěĕğĝġģîïīįıĭǐľĺļłñńňņöőøōŏǒŕřśšşŝťţüűūůŭųûǔÿŷźžż";
    static final String FOREIGN_UP = "ÄÅĀĄǍÇĆČĈĊĎËĒĖĘĚĔĞĜĠĢÎÏĪĮİĬǏĽĹĻŁÑŃŇŅÖŐØŌŎǑŔŘŚŠŞŜŤŢÜŰŪŮŬŲÛǓŸŶŹŽŻ";
    static final String FOREIGN_BASE = "aaaaacccccdeeeeeeggggiiiiiiillllnnnnoooooorrssssttuuuuuuuuyyzzz";

    /** Thông tin một chữ cái (số nguyên): chữ gốc 0..25 | dấu phụ << 5 | thanh << 8 | cờ. */
    static final int SH_MOD = 5, SH_TONE = 8;
    static final int F_UPPER = 1 << 11, F_FOREIGN = 1 << 12, F_LETTER = 1 << 13;
    /** Chữ cái của biến thể đã thay chữ (I -> l, m <-> n...): dấu ở vị trí này không tính. */
    static final int F_FREE = 1 << 14;
    static final int TABLE_N = 0x1F00;
    static final int[] INFO = new int[TABLE_N];

    static {
        for (int c = 'a'; c <= 'z'; c++) {
            INFO[c] = F_LETTER | (c - 'a');
            INFO[c - 32] = F_LETTER | F_UPPER | (c - 'a');
        }
        for (int f = 0; f < 12; f++) {
            int b = FAM_BASE.charAt(f) - 'a';
            for (int t = 0; t < 6; t++) {
                INFO[FAM_LO[f].charAt(t)] = F_LETTER | b | (FAM_MOD[f] << SH_MOD) | (t << SH_TONE);
                INFO[FAM_UP[f].charAt(t)] = F_LETTER | F_UPPER | b | (FAM_MOD[f] << SH_MOD) | (t << SH_TONE);
            }
        }
        INFO[0x111] = F_LETTER | ('d' - 'a') | (4 << SH_MOD);
        INFO[0x110] = F_LETTER | F_UPPER | ('d' - 'a') | (4 << SH_MOD);
        // Ð (eth hoa) trông y hệt Đ
        INFO[0xD0] = INFO[0x110];
        for (int i = 0; i < FOREIGN_LO.length(); i++) {
            int b = FOREIGN_BASE.charAt(i) - 'a';
            INFO[FOREIGN_LO.charAt(i)] = F_LETTER | F_FOREIGN | b;
            INFO[FOREIGN_UP.charAt(i)] = F_LETTER | F_FOREIGN | F_UPPER | b;
        }
        // ð (eth thường): đ đọc sai
        INFO[0xF0] = F_LETTER | F_FOREIGN | ('d' - 'a') | (4 << SH_MOD);
    }

    static int info(int cp) {
        return cp >= 0 && cp < TABLE_N ? INFO[cp] : 0;
    }

    /** Ký tự là chữ cái trong bảng chữ của bộ sửa (chữ tiếng Việt, chữ Latinh có dấu bộ nhận dạng hay trả về nhầm). */
    public static boolean isLetter(int cp) {
        return (info(cp) & F_LETTER) != 0;
    }

    static int baseOf(int l) {
        return l & 31;
    }

    static int modOf(int l) {
        return (l >> SH_MOD) & 7;
    }

    static int toneOf(int l) {
        return (l >> SH_TONE) & 7;
    }

    static boolean vowel(int b) {
        return b == 0 || b == 4 || b == 8 || b == 14 || b == 20 || b == 24;
    }

    /** Mã Unicode của chữ (gốc, dấu phụ, thanh, hoa / thường). */
    static int glyph(int b, int mod, int tone, boolean upper) {
        if (vowel(b)) {
            for (int f = 0; f < 12; f++) {
                if (FAM_BASE.charAt(f) - 'a' == b && FAM_MOD[f] == mod) {
                    return upper ? FAM_UP[f].charAt(tone) : FAM_LO[f].charAt(tone);
                }
            }
            return 'a' + b;
        }
        if (mod == 4) return upper ? 0x110 : 0x111;
        return upper ? 'A' + b : 'a' + b;
    }

    // ================================================================== chính tả âm tiết

    static final String[] ONSETS = {"", "b", "c", "ch", "d", "D", "g", "gh", "gi", "h", "k", "kh", "l", "m", "n", "ng", "ngh",
            "nh", "p", "ph", "qu", "r", "s", "t", "th", "tr", "v", "x"};
    static final String[] CODAS = {"", "c", "ch", "m", "n", "ng", "nh", "p", "t"};
    static final HashSet<String> ONSET_SET = new HashSet<>(), CODA_SET = new HashSet<>();

    static {
        for (String s : ONSETS) ONSET_SET.add(s);
        for (String s : CODAS) CODA_SET.add(s);
    }

    /** Phụ âm (đ viết là 'D') của các chữ ls[from, to); null nếu có nguyên âm / chữ có dấu khác. */
    static String consonants(int[] ls, int from, int to) {
        StringBuilder sb = new StringBuilder();
        for (int k = from; k < to; k++) {
            int b = baseOf(ls[k]), m = modOf(ls[k]);
            if (m == 4 && b == 3) sb.append('D');
            else if (m == 0) sb.append((char) ('a' + b));
            else return null;
        }
        return sb.toString();
    }

    /**
     * Phân tích âm tiết (các chữ ls[0, n), chữ thường): (đầu nhóm nguyên âm << 8) | cuối nhóm nguyên âm; -1 nếu phụ âm đầu
     * / âm cuối không hợp lệ hoặc sai quy tắc c / k, g / gh, ng / ngh. Không xét vần và thanh.
     */
    static int parse(int[] ls, int n) {
        int i = 0;
        while (i < n && !vowel(baseOf(ls[i]))) i++;
        if (i == n || i > 3) return -1;
        String on = consonants(ls, 0, i);
        if (on == null) return -1;
        if (on.equals("g") && baseOf(ls[i]) == 8 && modOf(ls[i]) == 0 && i + 1 < n && vowel(baseOf(ls[i + 1]))) {
            i++;
            on = "gi";
        } else if (on.equals("q")) {
            if (baseOf(ls[i]) != 20 || modOf(ls[i]) != 0 || i + 1 >= n || !vowel(baseOf(ls[i + 1]))) return -1;
            i++;
            on = "qu";
        }
        if (!ONSET_SET.contains(on)) return -1;
        int j = i;
        while (j < n && vowel(baseOf(ls[j]))) j++;
        if (j - i > 3 || n - j > 2) return -1;
        String coda = consonants(ls, j, n);
        if (coda == null || !CODA_SET.contains(coda)) return -1;
        int v0 = baseOf(ls[i]);
        boolean front = v0 == 4 || v0 == 8 || v0 == 24;
        if (on.equals("k") && !front) return -1;
        if (on.equals("c") && front) return -1;
        if ((on.equals("gh") || on.equals("ngh")) && !(v0 == 4 || v0 == 8)) return -1;
        if ((on.equals("g") || on.equals("ng")) && v0 == 4) return -1;
        if (on.equals("ng") && v0 == 8) return -1;
        return (i << 8) | j;
    }

    /** Vần (nhóm nguyên âm + âm cuối, có dấu phụ, không thanh) dạng khoá. */
    static String rhymeKey(int[] ls, int n, int from) {
        StringBuilder sb = new StringBuilder();
        for (int k = from; k < n; k++) sb.append((char) ('a' + baseOf(ls[k])));
        sb.append('|');
        for (int k = from; k < n; k++) sb.append((char) ('0' + modOf(ls[k])));
        return sb.toString();
    }

    /**
     * Vị trí dấu thanh chuẩn (kiểu mới): nguyên âm có dấu phụ cuối cùng; một nguyên âm; có âm cuối -> nguyên âm cuối;
     * ba nguyên âm -> giữa; oa / oe / uy -> nguyên âm thứ hai; còn lại -> nguyên âm đầu.
     */
    static int tonePos(int[] ls, int n, int i, int j) {
        int last = -1;
        for (int k = i; k < j; k++) {
            int m = modOf(ls[k]);
            if (m >= 1 && m <= 3) last = k;
        }
        if (last >= 0) return last;
        if (j - i == 1) return i;
        if (j < n) return j - 1;
        if (j - i == 3) return i + 1;
        if (oaLike(ls, i)) return i + 1;
        return i;
    }

    /** Hai nguyên âm ls[i], ls[i+1] là oa / oe / uy (dấu thanh đặt được ở cả hai kiểu). */
    static boolean oaLike(int[] ls, int i) {
        int a = baseOf(ls[i]), b = baseOf(ls[i + 1]);
        return (a == 14 && (b == 0 || b == 4)) || (a == 20 && b == 24);
    }

    /** Khoá của âm tiết: chữ gốc | dấu phụ từng chữ | thanh (ASCII). */
    static String sylKey(int[] ls, int n, int tone) {
        StringBuilder sb = new StringBuilder(2 * n + 3);
        for (int k = 0; k < n; k++) sb.append((char) ('a' + baseOf(ls[k])));
        sb.append('|');
        for (int k = 0; k < n; k++) sb.append((char) ('0' + modOf(ls[k])));
        sb.append((char) ('0' + tone));
        return sb.toString();
    }

    static String baseKey(int[] ls, int n) {
        char[] c = new char[n];
        for (int k = 0; k < n; k++) c[k] = (char) ('a' + baseOf(ls[k]));
        return new String(c);
    }

    // ================================================================== dữ liệu

    int count;
    int[] cost;
    /** Chữ của từng âm tiết (chữ gốc | dấu phụ << 5), thanh, vị trí dấu thanh chuẩn, nhóm nguyên âm. */
    int[][] lets;
    int[] tone, tpos, vStart, vEnd;
    final HashMap<String, Integer> byKey = new HashMap<>();
    final HashMap<String, int[]> byBase = new HashMap<>();
    final HashSet<String> rhymes = new HashSet<>();
    /** Cặp âm tiết của từ ghép: với âm tiết a, các giá trị (b << 1) | (có ở cả hai từ điển ? 1 : 0), b tăng dần. */
    int[][] pairs;

    private VietSpell() {}

    public int size() {
        return count;
    }

    public static VietSpell load(InputStream in) throws IOException {
        ByteArrayOutputStream bo = new ByteArrayOutputStream(400 * 1024);
        byte[] buf = new byte[64 * 1024];
        int n;
        while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
        return parse(bo.toByteArray());
    }

    /** Đọc dữ liệu vispell.txt; ném IllegalArgumentException nếu sai định dạng. */
    public static VietSpell parse(byte[] data) {
        String text;
        try {
            text = new String(data, "UTF-8");
        } catch (java.io.UnsupportedEncodingException e) {
            throw new IllegalArgumentException(e);
        }
        String[] lines = text.split("\n", -1);
        if (lines.length == 0 || !lines[0].trim().equals("VISPELL 1")) throw new IllegalArgumentException("vispell: sai phiên bản");
        VietSpell v = new VietSpell();
        int li = 1;
        while (li < lines.length && (lines[li].startsWith("#") || lines[li].trim().length() == 0)) li++;
        if (li >= lines.length || !lines[li].startsWith("S ")) throw new IllegalArgumentException("vispell: thiếu phần S");
        int n = parseInt(lines[li].substring(2).trim());
        if (n < 0 || n > 200000 || li + n >= lines.length) throw new IllegalArgumentException("vispell: số âm tiết sai");
        li++;
        v.count = n;
        v.cost = new int[n];
        v.lets = new int[n][];
        v.tone = new int[n];
        v.tpos = new int[n];
        v.vStart = new int[n];
        v.vEnd = new int[n];
        HashMap<String, ArrayList<Integer>> groups = new HashMap<>();
        ArrayList<String> baseOrder = new ArrayList<>();
        for (int id = 0; id < n; id++, li++) {
            String ln = lines[li];
            int sp = ln.lastIndexOf(' ');
            if (sp <= 0) throw new IllegalArgumentException("vispell: dòng âm tiết sai: " + ln);
            v.cost[id] = parseInt(ln.substring(sp + 1).trim());
            String s = ln.substring(0, sp);
            int[] ls = new int[s.length()];
            int m = 0, tn = 0, t = 0;
            boolean ok = s.length() > 0 && s.length() <= 10;
            for (int i = 0; i < s.length() && ok; ) {
                int cp = s.codePointAt(i);
                i += Character.charCount(cp);
                int f = info(cp);
                if ((f & F_LETTER) == 0 || (f & (F_FOREIGN | F_UPPER)) != 0) {
                    ok = false;
                    break;
                }
                if (toneOf(f) != 0) {
                    tn++;
                    t = toneOf(f);
                }
                ls[m++] = f & ((1 << SH_TONE) - 1);
            }
            int p = ok && tn <= 1 ? parse(ls, m) : -1;
            if (p < 0) {
                // dòng hỏng: giữ chỉ số (các cặp tham chiếu theo thứ tự dòng), không dùng âm tiết này
                v.lets[id] = new int[0];
                v.cost[id] = Integer.MAX_VALUE / 4;
                continue;
            }
            int[] own = new int[m];
            System.arraycopy(ls, 0, own, 0, m);
            v.lets[id] = own;
            v.tone[id] = t;
            v.vStart[id] = p >> 8;
            v.vEnd[id] = p & 255;
            v.tpos[id] = tonePos(own, m, p >> 8, p & 255);
            String key = sylKey(own, m, t);
            if (v.byKey.containsKey(key)) continue;
            v.byKey.put(key, id);
            v.rhymes.add(rhymeKey(own, m, p >> 8));
            String bk = baseKey(own, m);
            ArrayList<Integer> g = groups.get(bk);
            if (g == null) {
                g = new ArrayList<>();
                groups.put(bk, g);
                baseOrder.add(bk);
            }
            g.add(id);
        }
        for (String bk : baseOrder) {
            ArrayList<Integer> g = groups.get(bk);
            int[] arr = new int[g.size()];
            for (int i = 0; i < arr.length; i++) arr[i] = g.get(i);
            v.byBase.put(bk, arr);
        }
        v.pairs = new int[n][];
        int[] empty = new int[0];
        for (int i = 0; i < n; i++) v.pairs[i] = empty;
        while (li < lines.length && !lines[li].startsWith("P ")) li++;
        if (li < lines.length) {
            li++;
            for (; li < lines.length; li++) {
                String ln = lines[li].trim();
                if (ln.length() == 0) continue;
                String[] parts = fields(ln);
                int a = parseInt(parts[0]);
                if (a < 0 || a >= n) throw new IllegalArgumentException("vispell: cặp sai: " + ln);
                int[] vals = new int[parts.length - 1];
                int b = 0;
                for (int k = 1; k < parts.length; k++) {
                    int val = parseInt(parts[k]);
                    b += val >> 1;
                    if (b < 0 || b >= n) throw new IllegalArgumentException("vispell: cặp sai: " + ln);
                    vals[k - 1] = (b << 1) | (val & 1);
                }
                v.pairs[a] = vals;
            }
        }
        return v;
    }

    /** Các từ (ngăn bằng một hay nhiều dấu cách) của một dòng. */
    static String[] fields(String s) {
        ArrayList<String> out = new ArrayList<>();
        int i = 0, n = s.length();
        while (i < n) {
            while (i < n && s.charAt(i) == ' ') i++;
            int j = i;
            while (j < n && s.charAt(j) != ' ') j++;
            if (j > i) out.add(s.substring(i, j));
            i = j;
        }
        return out.toArray(new String[0]);
    }

    static int parseInt(String s) {
        try {
            return Integer.parseInt(s);
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException("vispell: số sai: " + s);
        }
    }

    /** Cặp (a, b) là từ ghép trong từ điển: 2 = có ở cả hai từ điển, 1 = một từ điển, 0 = không. */
    int pairLevel(int a, int b) {
        if (a < 0 || b < 0) return 0;
        int[] arr = pairs[a];
        int lo = 0, hi = arr.length - 1;
        while (lo <= hi) {
            int mid = (lo + hi) >>> 1;
            int v = arr[mid] >> 1;
            if (v == b) return (arr[mid] & 1) != 0 ? 2 : 1;
            if (v < b) lo = mid + 1;
            else hi = mid - 1;
        }
        return 0;
    }

    // ================================================================== tham số (đơn vị: -100 log10 xác suất)

    /** Dấu chồng (dấu phụ + dấu thanh trên cùng một nguyên âm: ấ, ế, ố, ắ...): mất dấu phụ / mất dấu thanh. */
    static final int C_STK_DROP_MOD = 45, C_STK_DROP_TONE = 100;
    /** Dấu chồng: một dấu đọc thành dấu khác; cả hai gộp thành một dấu khác ("ố" -> "õ"); mất cả hai. */
    static final int C_STK_SUB = 80, C_STK_MERGE = 55, C_STK_DROP2 = 130;
    /** Một dấu trên: mất; đọc thành dấu khác; dấu thừa. */
    static final int C_DROP1 = 120, C_SUB1 = 110, C_ADD = 170;
    static final int C_DROP_HORN = 70, C_ADD_HORN = 150, C_DROP_DOT = 110, C_ADD_DOT = 160, C_DROP_STROKE = 60, C_ADD_STROKE = 180;
    static final int C_FOREIGN = 40;
    /** Biến thể nhầm chữ của bộ nhận dạng. */
    static final int C_IL0 = 40, C_LI = 50, C_MN = 90, C_OE = 70, C_RU = 80, C_DEL = 130, C_INS = 110, C_JUNK = 40, C_CASE = 20,
            C_ZERO = 40;
    /** Giữ nguyên: âm tiết có trong từ điển (thưởng), âm tiết lạ nhưng đúng cấu trúc, chữ sai chính tả. */
    static final int KEEP_BONUS = 20, UNKNOWN_KEEP = 700, INVALID_KEEP = 750;
    /**
     * Giữ nguyên từ KHÔNG DẤU viết thường (hoặc kiểu "LSet") không có trong từ điển: trong văn bản có dấu đó thường là từ nước
     * ngoài / tên lệnh ("bit", "chat", "top") hơn là chữ mất dấu, nên chỉ đổi thành âm tiết hay gặp ("cac" -> "các") hoặc
     * khi có ngữ cảnh ủng hộ, không thành âm tiết hiếm ("bit" -> "bịt").
     */
    static final int PLAIN_KEEP = 430;
    /**
     * Thưởng cặp âm tiết là từ ghép của từ điển theo mức (không / một từ điển / cả hai): khi chọn chữ cho từ sai chính tả
     * (PAIR) và — dè dặt hơn — khi xét đổi một âm tiết đúng chính tả (PAIR_GATE: "hơn nửa" không thành "hơn nữa").
     */
    static final int[] PAIR = {0, 100, 150}, PAIR_GATE = {0, 40, 90};
    /**
     * Âm tiết đã có ở chỗ khác trên trang (mô hình "bộ nhớ đệm"): P(c | trang) = 0,9 P(c) + 0,1 n / N với n số lần xuất
     * hiện ở chỗ khác, N số từ tiếng Việt của trang -> thưởng 100 log10(0,9 + 0,1 n / (N P(c))): lớn với từ hiếm gặp lặp
     * lại (bảng vật tư), gần 0 với từ rất hay gặp ("có", "và"). CACHE_G[i] = thưởng khi z = 100 log10(n / (N P(c))) = 25 i.
     */
    static final int[] CACHE_G = {0, 3, 9, 17, 28, 43, 61, 81, 104, 127, 151, 176, 200, 225, 250, 275, 300};
    static final int CACHE_MAX = 160, CACHE_KEEP_MAX = 30;
    /** round(100 log10 n) với n = 0..100. */
    static final int[] LOG100 = {0, 0, 30, 48, 60, 70, 78, 85, 90, 95, 100, 104, 108, 111, 115, 118, 120, 123, 126, 128, 130, 132,
            134, 136, 138, 140, 141, 143, 145, 146, 148, 149, 151, 152, 153, 154, 156, 157, 158, 159, 160, 161, 162, 163, 164, 165,
            166, 167, 168, 169, 170, 171, 172, 172, 173, 174, 175, 176, 176, 177, 178, 179, 179, 180, 181, 181, 182, 183, 183, 184,
            185, 185, 186, 186, 187, 188, 188, 189, 189, 190, 190, 191, 191, 192, 192, 193, 193, 194, 194, 195, 195, 196, 196, 197,
            197, 198, 198, 199, 199, 200, 200};
    /**
     * Đổi âm tiết có trong từ điển: phương án mới phải hơn ít nhất MARGIN_VALID và ngữ cảnh nghiêng về nó (từ ghép + bộ nhớ
     * đệm >= CTX_SUPPORT, hoặc riêng bộ nhớ đệm >= CACHE_SUPPORT) — hoặc âm tiết đọc được rất hiếm (chi phí >= RARE) và lỗi
     * đọc nhẹ (chi phí kênh <= RARE_CHANNEL).
     */
    static final int MARGIN_VALID = 80, CTX_SUPPORT = 50, CACHE_SUPPORT = 30, RARE = 650, RARE_CHANNEL = 100, CAP_FREQ = 450;
    static final int MAX_CANDS = 10, MAX_LETTERS = 10;

    // ================================================================== từ

    static final int K_SKIP = 0, K_NUM = 1, K_VIET = 2;
    static final int ST_VALID = 0, ST_UNKNOWN = 1, ST_INVALID = 2;
    static final int CASE_LOWER = 0, CASE_TITLE = 1, CASE_UPPER = 2;
    /**
     * Cờ của một biến thể / ứng viên: V_EDIT — phải bớt một chữ cái (không tính chữ cái bị lặp đôi: "đđược", "tạii");
     * V_INS — phải thêm âm cuối; V_SUBST — thay một chữ cái (l -> i, m <-> n, ô -> ê, r / n -> ư); V_IL — "I hoa đầu từ là
     * chữ l"; V_LOSS — ứng viên ít dấu hơn chữ đọc được (bộ nhận dạng phải đọc THỪA dấu). Xem speculative().
     */
    static final int V_EDIT = 1, V_SUBST = 2, V_IL = 4, V_LOSS = 8, V_INS = 16;
    /** Văn bản không dấu: trang có từ MIN_PAGE_WORDS từ tiếng Việt trở lên mà chưa tới 1 / UNACCENTED_DIV số từ có dấu. */
    static final int MIN_PAGE_WORDS = 10, UNACCENTED_DIV = 4;
    /** Dòng có từ MIN_LINE_WORDS từ trở lên mà không từ nào có dấu: dòng không dấu / tiếng nước ngoài. */
    static final int MIN_LINE_WORDS = 3;

    /** Một từ của bộ nhận dạng đã phân tích. */
    static final class Tok {
        String text;
        int[] cps;
        /** Đơn vị (chữ cái đã ghép dấu tổ hợp / chữ số / ký tự khác): thông tin, vị trí bắt đầu trong cps. */
        int nu;
        int[] uInfo, uStart;
        /** Phần lõi [pre, post) (đơn vị); dấu câu trước / sau lõi. */
        int pre, post;
        boolean puncBefore, puncAfter;
        int kind = K_SKIP, status, sid = -1, casePat = -1;
        String fixed;
        boolean styleNew;
        int nc;
        int[] cSyl, cCost, cCase, cFlag;
        /** Chữ đọc được "sạch": không chữ lạ, tối đa một dấu thanh, hoa / thường đúng kiểu, không lẫn chữ số. */
        boolean clean;
        /** Có ít nhất một dấu (dấu phụ, dấu thanh, gạch đ, dấu của chữ lạ). */
        boolean marked;
        /** Chữ không dấu sai hình dạng âm tiết chỉ được xét nhờ rescue(). */
        boolean rescued;
        /** Lõi là chữ (không lẫn chữ số / ký tự khác), từ 2 chữ cái; bắt đầu bằng chữ hoa; chữ thường hoàn toàn. */
        boolean word, cap, lowerWord;
        /** Đứng ở vị trí của tên riêng (xem nameContext). */
        boolean nameCtx;
        /** Chỉ được giữ nguyên (sau khi một lần đổi không đủ chắc chắn). */
        boolean forced;
        int choice;
    }

    /** Một biến thể của chữ đọc được: các chữ cái (thường), chi phí, kiểu chữ khi ghi ra, cờ V_*. */
    static final class Variant {
        final int[] ls;
        final int n, cost, caseOut, flags;

        Variant(int[] ls, int n, int cost, int caseOut, int flags) {
            this.ls = ls;
            this.n = n;
            this.cost = cost;
            this.caseOut = caseOut;
            this.flags = flags;
        }
    }

    static Tok analyzeTok(String text) {
        Tok t = new Tok();
        t.text = text;
        int len = text == null ? 0 : text.length();
        int[] cps = new int[len];
        int nc = 0;
        for (int i = 0; i < len; ) {
            int cp = text.codePointAt(i);
            i += Character.charCount(cp);
            cps[nc++] = cp;
        }
        // (cặp thay thế -> một mã: ít mã hơn số ký tự UTF-16)
        if (nc < len) cps = java.util.Arrays.copyOf(cps, nc);
        t.cps = cps;
        int[] uInfo = new int[nc + 1], uStart = new int[nc + 1];
        int nu = 0;
        for (int i = 0; i < nc; i++) {
            int cp = cps[i];
            if (cp >= 0x300 && cp <= 0x36F && nu > 0 && (uInfo[nu - 1] & F_LETTER) != 0) {
                uInfo[nu - 1] = combine(uInfo[nu - 1], cp);
                continue;
            }
            uStart[nu] = i;
            uInfo[nu] = info(cp);
            if (uInfo[nu] == 0 && cp >= '0' && cp <= '9') uInfo[nu] = -(cp - '0' + 1);
            nu++;
        }
        uStart[nu] = nc;
        t.nu = nu;
        t.uInfo = uInfo;
        t.uStart = uStart;
        int pre = 0, post = nu;
        while (pre < nu && uInfo[pre] == 0) pre++;
        while (post > pre && uInfo[post - 1] == 0) post--;
        t.pre = pre;
        t.post = post;
        t.puncBefore = pre > 0;
        t.puncAfter = post < nu;
        return t;
    }

    /** Ghép dấu tổ hợp vào chữ cái đứng trước; dấu không ghép được -> chữ "lạ". */
    static int combine(int f, int cp) {
        int b = baseOf(f), m = modOf(f), t = toneOf(f);
        int tone = cp == 0x300 || cp == 0x340 ? 1 : cp == 0x301 || cp == 0x341 ? 2 : cp == 0x309 ? 3 : cp == 0x303 ? 4 : cp == 0x323 ? 5 : 0;
        if (tone != 0 && vowel(b) && t == 0 && (f & F_FOREIGN) == 0) return f | (tone << SH_TONE);
        int mod = cp == 0x306 ? 1 : cp == 0x302 ? 2 : cp == 0x31B ? 3 : 0;
        if (mod != 0 && m == 0 && (f & F_FOREIGN) == 0 && ((mod == 1 && b == 0) || (mod == 2 && (b == 0 || b == 4 || b == 14))
                || (mod == 3 && (b == 14 || b == 20)))) {
            return f | (mod << SH_MOD);
        }
        return f | F_FOREIGN;
    }

    // ================================================================== sửa

    /**
     * Sửa các dòng chữ của MỘT trang: lines[i] = các từ của dòng i theo thứ tự đọc (trái sang phải). Trả về mảng cùng
     * kích thước; từ không đổi giữ nguyên đối tượng chuỗi. Không bao giờ ném lỗi do dữ liệu xấu.
     */
    public String[][] correctLines(String[][] lines) {
        // chữ đã sửa là bằng chứng mới cho các từ khác của trang (bảng lặp lại): sửa lại tới khi không đổi gì nữa (tối đa 3
        // lượt) -> sửa kết quả đã sửa không đổi gì thêm
        String[][] cur = lines;
        for (int pass = 0; pass < 3; pass++) {
            String[][] next = correctOnce(cur);
            boolean same = true;
            for (int l = 0; l < next.length && same; l++) {
                for (int i = 0; i < next[l].length && same; i++) same = next[l][i] == null ? cur[l][i] == null : next[l][i].equals(cur[l][i]);
            }
            cur = next;
            if (same) break;
        }
        return cur;
    }

    String[][] correctOnce(String[][] lines) {
        int nl = lines == null ? 0 : lines.length;
        String[][] out = new String[nl][];
        Tok[][] toks = new Tok[nl][];
        // số lần mỗi âm tiết có mặt trên trang; ô cuối: số từ tiếng Việt của trang
        int[] seen = new int[count + 1];
        for (int l = 0; l < nl; l++) {
            String[] ws = lines[l];
            int n = ws == null ? 0 : ws.length;
            toks[l] = new Tok[n];
            out[l] = new String[n];
            for (int i = 0; i < n; i++) {
                out[l][i] = ws[i];
                Tok t = analyzeTok(ws[i]);
                surface(t);
                prepare(t);
                toks[l][i] = t;
                if (t.sid >= 0) seen[t.sid]++;
                if (t.sid >= 0 || t.kind == K_VIET) seen[count]++;
            }
        }
        skipUnaccented(toks);
        for (int l = 0; l < nl; l++) nameContext(toks[l]);
        for (int l = 0; l < nl; l++) {
            Tok[] ts = toks[l];
            int n = ts.length;
            int before = edgeSyl(toks, l, -1), after = edgeSyl(toks, l, 1);
            int i = 0;
            while (i < n) {
                if (ts[i].kind == K_NUM) out[l][i] = ts[i].fixed;
                if (ts[i].kind != K_VIET) {
                    i++;
                    continue;
                }
                int j = i;
                while (j < n && ts[j].kind == K_VIET) j++;
                decode(ts, i, j, seen, before, after);
                for (int k = i; k < j; k++) {
                    Tok t = ts[k];
                    if (t.cSyl[t.choice] >= 0) out[l][k] = render(t, t.choice);
                }
                i = j;
            }
        }
        return out;
    }

    /**
     * Âm tiết (như đọc được, có trong từ điển) ở mép dòng kế bên của dòng l: từ cuối của dòng trên (dir = -1) hoặc từ đầu
     * của dòng dưới (dir = 1); -1 nếu không có. Từ ghép hay bị ngắt qua dòng ("dán nhãn tài / sản", "cá / trắm") nên âm tiết
     * đó được dùng để GIỮ chữ đọc được, không dùng làm chứng để đổi chữ (ô bảng kế bên cũng là "dòng kế bên").
     */
    static int edgeSyl(Tok[][] toks, int l, int dir) {
        int m = l + dir;
        while (m >= 0 && m < toks.length && toks[m].length == 0) m += dir;
        if (m < 0 || m >= toks.length) return -1;
        Tok t = toks[m][dir < 0 ? toks[m].length - 1 : 0];
        return (dir < 0 ? t.puncAfter : t.puncBefore) ? -1 : t.sid;
    }

    /** Hình thức bề ngoài của từ: là chữ, viết hoa / thường, có dấu. */
    static void surface(Tok t) {
        int letters = 0, upper = 0;
        boolean other = false;
        for (int k = t.pre; k < t.post; k++) {
            int f = t.uInfo[k];
            if (f <= 0) {
                other = true;
                continue;
            }
            letters++;
            if ((f & F_UPPER) != 0) upper++;
            if (modOf(f) != 0 || toneOf(f) != 0 || (f & F_FOREIGN) != 0) t.marked = true;
        }
        t.word = !other && letters >= 2;
        t.cap = t.post > t.pre && t.uInfo[t.pre] > 0 && (t.uInfo[t.pre] & F_UPPER) != 0;
        t.lowerWord = !other && letters >= 1 && upper == 0;
    }

    /**
     * Văn bản KHÔNG DẤU (tin nhắn, giấy báo ngân hàng "NGUYEN VAN A CHUYEN TIEN", hộ chiếu, dòng tiếng nước ngoài): chữ
     * không dấu ở đó là chữ đúng, không phải chữ bị đọc mất dấu — thêm dấu cho vài từ chỉ làm hỏng văn bản. Từ không dấu
     * được để nguyên khi cả dòng (từ MIN_LINE_WORDS từ trở lên) không từ nào có dấu, hoặc cả trang gần như không có dấu.
     */
    void skipUnaccented(Tok[][] toks) {
        int words = 0, marked = 0;
        for (Tok[] ts : toks) {
            for (Tok t : ts) {
                if (t.kind != K_VIET && t.sid < 0) continue;
                words++;
                if (t.marked) marked++;
            }
        }
        boolean page = words >= MIN_PAGE_WORDS && marked * UNACCENTED_DIV < words;
        for (Tok[] ts : toks) {
            int lw = 0, lm = 0;
            for (Tok t : ts) {
                if (!t.word) continue;
                lw++;
                if (t.marked) lm++;
            }
            boolean line = lw >= MIN_LINE_WORDS && lm == 0;
            if (!page && !line) continue;
            for (Tok t : ts) if (t.kind == K_VIET && !t.marked) t.kind = K_SKIP;
        }
    }

    /**
     * Vị trí của tên riêng: từ viết hoa chữ đầu KHÔNG đứng đầu câu — đứng sau một từ viết thường / một từ viết hoa chữ
     * đầu / một chữ hoa đứng riêng trên cùng dòng mà giữa hai từ không có dấu ngắt câu ("huyện Lắk", "bà Nặm", "Krông
     * Pắc", "A Lềnh", "Pà Thẻn, Chứt, Lự": sau dấu phẩy tiếng Việt không viết hoa; sau từ viết hoa toàn bộ, mã, số thì
     * không tính — "GIẤY ĐỀ NGHỊ Kính gửi", "MH-038 Cái": đầu câu / ô bảng khác) — hoặc đứng ngay trước một từ viết hoa
     * chữ đầu / một chữ hoa đứng riêng ("Pác Nặm", "Y Moan", "Giáy, Giẻ Triêng").
     */
    static void nameContext(Tok[] ts) {
        int n = ts.length;
        for (int i = 0; i < n; i++) {
            Tok t = ts[i];
            if (!t.cap) continue;
            boolean nm = i > 0 && !t.puncBefore && (ts[i - 1].lowerWord || nameLike(ts[i - 1])) && !endsClause(ts[i - 1]);
            if (!nm && i + 1 < n && !ts[i + 1].puncBefore && !endsClause(t)) nm = nameLike(ts[i + 1]);
            t.nameCtx = nm;
        }
    }

    /** Sau lõi của từ có dấu ngắt câu (mọi ký tự không phải chữ / số, trừ dấu phẩy). */
    static boolean endsClause(Tok t) {
        for (int q = t.uStart[t.post]; q < t.cps.length; q++) if (t.cps[q] != ',') return true;
        return false;
    }

    /**
     * Từ ts[g] đứng liền (cùng dòng, giữa hai từ không có dấu ngắt câu) một CHỮ HOA ĐỨNG RIÊNG — tên đệm trong họ tên của
     * nhiều dân tộc ("Giàng A Páo", "Vừ A Dính", "Y Ngông", "H Hen"): chữ đó không phải âm tiết viết hoa chữ đầu nên phép
     * kiểm "đứng cạnh từ viết hoa chữ đầu khác" không thấy, và họ có trong từ điển ("Giàng") bị đổi theo từ khác một dấu
     * lặp lại trên trang ("Hà Giang") nhờ bộ nhớ đệm.
     */
    static boolean besideInitial(Tok[] ts, int g) {
        Tok t = ts[g];
        if (g > 0 && !t.puncBefore && initial(ts[g - 1]) && !endsClause(ts[g - 1])) return true;
        return g + 1 < ts.length && !ts[g + 1].puncBefore && !endsClause(t) && initial(ts[g + 1]);
    }

    /** Một chữ hoa đứng riêng (lõi của từ chỉ có một chữ cái viết hoa). */
    static boolean initial(Tok t) {
        return t.cap && t.post - t.pre == 1;
    }

    /** Từ viết hoa chữ đầu (các chữ sau viết thường) hoặc một chữ hoa đứng riêng. */
    static boolean nameLike(Tok t) {
        if (!t.cap) return false;
        int n = t.post - t.pre;
        if (n == 1) return true;
        for (int k = t.pre + 1; k < t.post; k++) {
            int f = t.uInfo[k];
            if (f > 0 && (f & F_UPPER) == 0) return true;
        }
        return false;
    }

    /** Phân loại từ và dựng các ứng viên. */
    void prepare(Tok t) {
        int pre = t.pre, post = t.post;
        if (post <= pre) return;
        int letters = 0, digits = 0, others = 0, zeros = 0;
        for (int k = pre; k < post; k++) {
            int f = t.uInfo[k];
            if (f > 0) letters++;
            else if (f < 0) {
                digits++;
                if (f == -1) zeros++;
            } else others++;
        }
        if (digits > 0) {
            String fix = numericFix(t);
            if (fix != null) {
                t.kind = K_NUM;
                t.fixed = fix;
                return;
            }
            // "he0": chữ số 0 lẫn trong chữ -> chữ o
            if (!(digits == 1 && zeros == 1 && others == 0 && letters >= 2)) return;
        } else if (others > 0) {
            return;
        }
        int n = post - pre;
        if (n > MAX_LETTERS) return;
        int[] raw = new int[n];
        int nUp = 0, nLo = 0;
        boolean zero = false;
        for (int k = 0; k < n; k++) {
            int f = t.uInfo[pre + k];
            if (f < 0) {
                raw[k] = F_LETTER | F_FREE | 14;
                zero = true;
                continue;
            }
            raw[k] = f;
            if ((f & F_UPPER) != 0) nUp++;
            else nLo++;
        }
        ArrayList<Variant> vs = new ArrayList<>();
        int pat;
        if (nUp == 0) pat = CASE_LOWER;
        else if (nLo == 0 && !zero) pat = n == 1 ? CASE_TITLE : CASE_UPPER;
        else if ((raw[0] & F_UPPER) != 0 && nUp == 1) pat = CASE_TITLE;
        else pat = -1;
        int[] low = lower(raw, n);
        boolean junkOnly = false;
        if (pat >= 0) {
            vs.add(new Variant(low, n, zero ? C_ZERO : 0, pat, 0));
        } else {
            // chữ hoa / thường lẫn lộn: ký tự rác trước chữ hoa ("iCông", "sCháo") hoặc chữ thường cùng hình chữ
            // hoa trong từ viết hoa ("cỘNG", "GIAo")
            boolean any = false;
            // "sƠn", "thÔng": một chữ hoa lạc giữa từ viết thường có trong từ điển -> chính từ đó (không bớt chữ nào)
            if (n >= 3 && !zero && nUp == 1 && (raw[0] & F_UPPER) == 0 && lookup(low, n) >= 0) {
                vs.add(new Variant(low, n, C_CASE, CASE_LOWER, 0));
                any = true;
            }
            if (n >= 3 && !zero && (raw[1] & F_UPPER) != 0) {
                boolean title = true;
                for (int k = 2; k < n; k++) if ((raw[k] & F_UPPER) != 0) title = false;
                if (title) {
                    int[] rest = new int[n - 1];
                    System.arraycopy(low, 1, rest, 0, n - 1);
                    vs.add(new Variant(rest, n - 1, C_JUNK, CASE_TITLE, 0));
                    junkOnly = !any;
                    any = true;
                }
            }
            if (!zero && nUp >= 2 && nUp >= nLo) {
                boolean shape = true;
                for (int k = 0; k < n && shape; k++) {
                    if ((raw[k] & F_UPPER) != 0) continue;
                    int b = baseOf(raw[k]);
                    shape = b == 2 || b == 14 || b == 18 || b == 20 || b == 21 || b == 22 || b == 23 || b == 25;
                }
                if (shape) {
                    vs.add(new Variant(low, n, C_CASE, CASE_UPPER, 0));
                    any = true;
                    junkOnly = false;
                }
            }
            if (!any) return;
        }
        // trạng thái của chữ đọc được (theo biến thể đầu: chính chữ đọc được, hoặc phần sau ký tự rác)
        Variant v0 = vs.get(0);
        int st = classify(v0.ls, v0.n, raw, junkOnly || pat < 0 || zero);
        if (st < 0) {
            // chữ không dấu không có hình dạng âm tiết ("lru", "thlet"): vẫn sửa nếu một chỗ nhầm chữ quen thuộc của bộ nhận
            // dạng cho ra âm tiết của từ điển
            if (!rescue(v0, raw, pat)) return;
            st = ST_INVALID;
            t.rescued = true;
        }
        t.status = pat >= 0 && !zero ? st : ST_INVALID;
        t.casePat = pat;
        int nTone = 0;
        boolean foreign = false;
        for (int k = 0; k < n; k++) {
            if (raw[k] < 0 || (raw[k] & F_FREE) != 0) continue;
            if ((raw[k] & F_FOREIGN) != 0) foreign = true;
            if (toneOf(raw[k]) != 0) nTone++;
        }
        t.clean = pat >= 0 && !zero && !foreign && nTone <= 1;
        if (t.status == ST_VALID) t.sid = lookup(v0.ls, v0.n);
        t.styleNew = newStyle(v0.ls, v0.n);
        // biến thể nhầm chữ
        int base = vs.size();
        for (int vi = 0; vi < base; vi++) {
            Variant v = vs.get(vi);
            addVariants(vs, v, raw, pat, t.status == ST_INVALID);
        }
        // ứng viên
        HashMap<Integer, Integer> best = new HashMap<>();
        HashMap<Integer, Integer> bestCase = new HashMap<>();
        HashMap<Integer, Integer> bestFlag = new HashMap<>();
        ArrayList<Integer> order = new ArrayList<>();
        for (Variant v : vs) {
            int[] ids = byBase.get(baseKey(v.ls, v.n));
            if (ids == null) continue;
            for (int s : ids) {
                if (lets[s].length != v.n) continue;
                int c = cost[s] + v.cost + markCost(v.ls, v.n, s);
                Integer old = best.get(s);
                if (old == null) order.add(s);
                if (old == null || c < old) {
                    best.put(s, c);
                    bestCase.put(s, v.caseOut);
                    bestFlag.put(s, v.flags | (markLoss(v.ls, v.n, s) ? V_LOSS : 0));
                }
            }
        }
        int keepCost = t.status == ST_VALID ? cost[t.sid] - KEEP_BONUS : t.status == ST_UNKNOWN ? UNKNOWN_KEEP : INVALID_KEEP;
        if (t.status != ST_VALID && !t.marked && !zero && (pat == CASE_LOWER || (pat < 0 && (raw[0] & F_UPPER) != 0))) keepCost = PLAIN_KEEP;
        int m = order.size();
        int[] ids = new int[m + 1], cs = new int[m + 1], cc = new int[m + 1], cf = new int[m + 1];
        ids[0] = -1;
        cs[0] = keepCost;
        int k = 1;
        for (int s : order) {
            if (s == t.sid && t.status == ST_VALID && bestCase.get(s) == pat) continue;
            ids[k] = s;
            cs[k] = best.get(s);
            cc[k] = bestCase.get(s);
            cf[k] = bestFlag.get(s);
            k++;
        }
        sortCands(ids, cs, cc, cf, k);
        int nc = Math.min(k, MAX_CANDS);
        // giữ nguyên luôn là một ứng viên
        boolean hasKeep = false;
        for (int i = 0; i < nc; i++) if (ids[i] == -1) hasKeep = true;
        if (!hasKeep) {
            for (int i = nc; i < k; i++) {
                if (ids[i] == -1) {
                    ids[nc - 1] = ids[i];
                    cs[nc - 1] = cs[i];
                    cc[nc - 1] = cc[i];
                    cf[nc - 1] = cf[i];
                    sortCands(ids, cs, cc, cf, nc);
                    break;
                }
            }
        }
        if (nc <= 1) return;
        t.kind = K_VIET;
        t.nc = nc;
        t.cSyl = new int[nc];
        t.cCost = new int[nc];
        t.cCase = new int[nc];
        t.cFlag = new int[nc];
        System.arraycopy(ids, 0, t.cSyl, 0, nc);
        System.arraycopy(cs, 0, t.cCost, 0, nc);
        System.arraycopy(cc, 0, t.cCase, 0, nc);
        System.arraycopy(cf, 0, t.cFlag, 0, nc);
    }

    /** Sắp ứng viên theo chi phí; bằng nhau: giữ nguyên trước, rồi chỉ số âm tiết nhỏ trước (thứ tự toàn phần). */
    static void sortCands(int[] ids, int[] cs, int[] cc, int[] cf, int n) {
        for (int i = 1; i < n; i++) {
            int id = ids[i], c = cs[i], ca = cc[i], fl = cf[i];
            int j = i - 1;
            while (j >= 0 && (cs[j] > c || (cs[j] == c && ids[j] > id))) {
                ids[j + 1] = ids[j];
                cs[j + 1] = cs[j];
                cc[j + 1] = cc[j];
                cf[j + 1] = cf[j];
                j--;
            }
            ids[j + 1] = id;
            cs[j + 1] = c;
            cc[j + 1] = ca;
            cf[j + 1] = fl;
        }
    }

    static int[] lower(int[] raw, int n) {
        int[] out = new int[n];
        for (int k = 0; k < n; k++) out[k] = raw[k] & ~F_UPPER;
        return out;
    }

    /**
     * ST_VALID: âm tiết có trong từ điển; ST_UNKNOWN: không có nhưng đúng cấu trúc (phụ âm đầu, vần đã biết, thanh hợp với
     * âm cuối); ST_INVALID: sai chính tả; -1: không phải chữ tiếng Việt (mã, viết tắt, tiếng nước ngoài) -> bỏ qua.
     */
    int classify(int[] ls, int n, int[] raw, boolean broken) {
        int tones = 0, tone = 0;
        boolean marks = false, foreign = false, upper = true;
        for (int k = 0; k < n; k++) {
            int l = ls[k];
            if ((l & F_FOREIGN) != 0) foreign = true;
            if (toneOf(l) != 0) {
                tones++;
                tone = toneOf(l);
            }
            if (modOf(l) != 0 || toneOf(l) != 0) marks = true;
        }
        for (int k = 0; k < raw.length; k++) if ((raw[k] & F_UPPER) == 0) upper = false;
        int id = !foreign && tones <= 1 ? lookup(ls, n) : -1;
        // viết hoa không dấu, ngắn: chữ viết tắt ("EP", "VA", "TOC"), không sửa
        if (!marks && !foreign && upper && (n <= 2 || (n == 3 && id < 0))) return -1;
        if (id >= 0) return ST_VALID;
        int p = parse(ls, n);
        boolean shape = p >= 0 && rhymes.contains(rhymeKey(ls, n, p >> 8));
        if (!marks && !foreign) {
            // chữ không dấu: chỉ coi là tiếng Việt khi đúng hình dạng âm tiết
            if (!shape) return -1;
        }
        if (foreign || tones > 1 || !shape || broken) return ST_INVALID;
        int coda = p & 255;
        String cd = consonants(ls, coda, n);
        if (cd != null && (cd.equals("p") || cd.equals("t") || cd.equals("c") || cd.equals("ch")) && tone != 2 && tone != 5) return ST_INVALID;
        // ă, â luôn cần âm cuối
        if (coda == n && baseOf(ls[n - 1]) == 0 && (modOf(ls[n - 1]) == 1 || modOf(ls[n - 1]) == 2)) return ST_INVALID;
        return ST_UNKNOWN;
    }

    /** Chỉ số âm tiết của các chữ (thường, tối đa một thanh) trong từ điển; -1 nếu không có. */
    int lookup(int[] ls, int n) {
        int tone = 0, tones = 0;
        for (int k = 0; k < n; k++) {
            if ((ls[k] & (F_FOREIGN | F_FREE)) != 0) return -1;
            if (toneOf(ls[k]) != 0) {
                tones++;
                tone = toneOf(ls[k]);
            }
        }
        if (tones > 1) return -1;
        Integer id = byKey.get(sylKey(ls, n, tone));
        return id == null ? -1 : id;
    }

    /**
     * Chữ không dấu, viết thường / hoa chữ đầu, 2-6 chữ cái có nguyên âm mà không có hình dạng âm tiết: có biến thể nhầm chữ
     * (I -> l, l -> i, m <-> n, r / n -> ư) trùng chữ cái gốc của một âm tiết trong từ điển.
     */
    boolean rescue(Variant v0, int[] raw, int pat) {
        if ((pat != CASE_LOWER && pat != CASE_TITLE) || v0.n < 2 || v0.n > 6) return false;
        boolean vowel = false;
        for (int k = 0; k < v0.n; k++) {
            if ((v0.ls[k] & F_FOREIGN) != 0 || modOf(v0.ls[k]) != 0 || toneOf(v0.ls[k]) != 0) return false;
            if (vowel(baseOf(v0.ls[k]))) vowel = true;
        }
        if (!vowel) return false;
        ArrayList<Variant> tmp = new ArrayList<>();
        addVariants(tmp, v0, raw, pat, false);
        for (Variant v : tmp) if (byBase.get(baseKey(v.ls, v.n)) != null) return true;
        return false;
    }

    /** Chữ đọc được đặt dấu thanh kiểu mới ở vần mở oa / oe / uy ("hoà", "thuỷ"). */
    static boolean newStyle(int[] ls, int n) {
        int p = parse(ls, n);
        if (p < 0) return false;
        int i = p >> 8, j = p & 255;
        if (j != n || j - i != 2 || !oaLike(ls, i)) return false;
        for (int k = i; k < j; k++) if (modOf(ls[k]) != 0) return false;
        return toneOf(ls[i + 1]) != 0;
    }

    /** Thêm các biến thể nhầm chữ của v (chỉ một chỗ thay mỗi biến thể). */
    void addVariants(ArrayList<Variant> vs, Variant v, int[] raw, int pat, boolean bad) {
        int n = v.n;
        int[] ls = v.ls;
        // "Iớn": I hoa đầu từ viết thường là chữ l
        if (pat == CASE_TITLE && v.caseOut == CASE_TITLE && n >= 2 && raw.length == n && baseOf(raw[0]) == 8 && modOf(raw[0]) == 0
                && toneOf(raw[0]) == 0 && (raw[0] & F_FOREIGN) == 0) {
            int[] c = ls.clone();
            c[0] = F_LETTER | F_FREE | 11;
            vs.add(new Variant(c, n, v.cost + C_IL0, CASE_LOWER, v.flags | V_IL));
        }
        for (int k = 0; k < n; k++) {
            int b = baseOf(ls[k]);
            boolean foreign = (ls[k] & F_FOREIGN) != 0;
            // "thlét", "hlệu": i đọc thành l
            if (k >= 1 && b == 11 && !foreign) {
                int[] c = ls.clone();
                c[k] = F_LETTER | F_FREE | 8;
                vs.add(new Variant(c, n, v.cost + C_LI, v.caseOut, v.flags | V_SUBST));
            }
            // "címg", "nạng", "phín": m <-> n
            if ((b == 12 || b == 13) && !foreign) {
                int[] c = ls.clone();
                c[k] = F_LETTER | F_FREE | (b == 12 ? 13 : 12);
                vs.add(new Variant(c, n, v.cost + C_MN, v.caseOut, v.flags | V_SUBST));
            }
            // "tiốn", "kiổm", "Tön": ê đọc thành ô / ơ / ö
            if (b == 14 && k >= 1 && (foreign || baseOf(ls[k - 1]) == 8 || baseOf(ls[k - 1]) == 24)) {
                int[] c = ls.clone();
                int m = modOf(ls[k]);
                c[k] = foreign ? (F_LETTER | F_FREE | 4) : (F_LETTER | 4 | ((m == 3 ? 2 : m) << SH_MOD) | (toneOf(ls[k]) << SH_TONE));
                vs.add(new Variant(c, n, v.cost + C_OE, v.caseOut, v.flags | V_SUBST));
            }
            // "lru", "lnu": ư đọc thành r / n
            if (k >= 1 && (b == 17 || b == 13) && !foreign && !vowel(baseOf(ls[k - 1])) && (k + 1 == n || vowel(baseOf(ls[k + 1])))) {
                int[] c = ls.clone();
                c[k] = F_LETTER | F_FREE | 20;
                vs.add(new Variant(c, n, v.cost + C_RU, v.caseOut, v.flags | V_SUBST));
            }
        }
        if (!bad) return;
        // chữ sai chính tả mà không có âm tiết nào cùng chữ cái gốc: bớt một chữ cái ("Hạnth", "Cáải")
        if (n >= 3 && byBase.get(baseKey(ls, n)) == null) {
            for (int k = 0; k < n; k++) {
                int[] c = new int[n - 1];
                for (int q = 0, w = 0; q < n; q++) if (q != k) c[w++] = ls[q];
                // chữ cái lặp đôi là lỗi quen thuộc của bộ nhận dạng, tên riêng không có
                boolean dup = (k > 0 && ls[k - 1] == ls[k]) || (k + 1 < n && ls[k + 1] == ls[k]);
                vs.add(new Variant(c, n - 1, v.cost + C_DEL, v.caseOut, v.flags | (dup ? 0 : V_EDIT)));
            }
        }
        // vần mở không đứng một mình được (thiếu âm cuối: "tiế" -> "tiếp")
        int p = parse(ls, n);
        if (p >= 0 && (p & 255) == n && n + 2 <= MAX_LETTERS && !rhymes.contains(rhymeKey(ls, n, p >> 8))) {
            String[] codas = {"c", "t", "p", "m", "n", "ch", "ng", "nh"};
            for (String cd : codas) {
                int[] c = new int[n + cd.length()];
                System.arraycopy(ls, 0, c, 0, n);
                for (int q = 0; q < cd.length(); q++) c[n + q] = F_LETTER | (cd.charAt(q) - 'a');
                vs.add(new Variant(c, c.length, v.cost + C_INS, v.caseOut, v.flags | V_INS));
            }
        }
    }

    /**
     * Chữ đọc được ls có NHIỀU dấu hơn âm tiết s (đếm dấu phụ, gạch đ, dấu thanh; bỏ qua chữ lạ và chữ đã thay): muốn thành
     * s thì bộ nhận dạng phải đọc thừa dấu ("Nặm" -> "Năm", "Pắc" -> "Pác") — hiếm hơn nhiều so với mất / nhầm dấu.
     */
    boolean markLoss(int[] ls, int n, int s) {
        int[] sl = lets[s];
        int read = 0, cand = tone[s] != 0 ? 1 : 0;
        for (int k = 0; k < n; k++) {
            int o = ls[k];
            if ((o & (F_FOREIGN | F_FREE)) != 0) continue;
            if (modOf(o) != 0) read++;
            if (toneOf(o) != 0) read++;
            if (modOf(sl[k]) != 0) cand++;
        }
        return read > cand;
    }

    /** Chi phí kênh: chữ đọc được ls (thường, cùng chữ gốc với âm tiết s) khi chữ thật là âm tiết s. */
    int markCost(int[] ls, int n, int s) {
        int[] sl = lets[s];
        int T = tone[s], tp = tpos[s];
        int[] ca = new int[7], oa = new int[7];
        int hornC = 0, hornO = 0, dotC = 0, dotO = 0, strokeC = 0, strokeO = 0, foreign = 0;
        for (int k = 0; k < n; k++) {
            int o = ls[k];
            if ((o & F_FOREIGN) != 0) foreign++;
            if ((o & (F_FOREIGN | F_FREE)) != 0) continue;
            int mc = modOf(sl[k]), mo = modOf(o);
            if (mc == 1) ca[5]++;
            else if (mc == 2) ca[6]++;
            else if (mc == 3) hornC++;
            else if (mc == 4) strokeC++;
            if (mo == 1) oa[5]++;
            else if (mo == 2) oa[6]++;
            else if (mo == 3) hornO++;
            else if (mo == 4) strokeO++;
            if (k == tp) {
                if (T >= 1 && T <= 4) ca[T]++;
                else if (T == 5) dotC++;
            }
            int to = toneOf(o);
            if (to >= 1 && to <= 4) oa[to]++;
            else if (to == 5) dotO++;
        }
        int nC = 0, nO = 0, common = 0;
        for (int i = 1; i < 7; i++) {
            nC += ca[i];
            nO += oa[i];
            common += Math.min(ca[i], oa[i]);
        }
        int missing = nC - common, extra = nO - common;
        int c = foreign * C_FOREIGN;
        if (missing != 0 || extra != 0) {
            if (nC >= 2 && common == nC - 1 && extra == 0) {
                // mất một trong hai dấu chồng: dấu phụ (hay gặp) hay dấu thanh
                boolean modLost = ca[5] > oa[5] || ca[6] > oa[6];
                c += modLost ? C_STK_DROP_MOD : C_STK_DROP_TONE;
            } else if (nC >= 2 && common == nC - 1 && extra == 1) {
                c += C_STK_SUB;
            } else if (nC >= 2 && common == 0 && nO == 1) {
                c += C_STK_MERGE;
            } else if (nC >= 2 && nO == 0) {
                c += C_STK_DROP2;
            } else if (nC == 1 && nO == 0) {
                c += C_DROP1;
            } else if (nC == 1 && common == 0 && nO == 1) {
                c += C_SUB1;
            } else {
                int subs = Math.min(missing, extra);
                c += subs * C_SUB1 + (missing - subs) * C_DROP1 + (extra - subs) * C_ADD;
            }
        }
        if (hornC > hornO) c += (hornC - hornO) * C_DROP_HORN;
        else c += (hornO - hornC) * C_ADD_HORN;
        if (dotC > dotO) c += (dotC - dotO) * C_DROP_DOT;
        else c += (dotO - dotC) * C_ADD_DOT;
        if (strokeC > strokeO) c += (strokeC - strokeO) * C_DROP_STROKE;
        else c += (strokeO - strokeC) * C_ADD_STROKE;
        return c;
    }

    /**
     * Số trong từ có chữ I / l / O lẫn vào ("I4" -> "14", "2O26" -> "2026", "Dl2" -> "D12"): phần số (sau tối đa hai chữ hoa không phải
     * I / O đứng đầu) chỉ gồm chữ số, dấu . , và các chữ I l O; có ít nhất một chữ số thật; mỗi chữ nhầm đứng sát một chữ số
     * hoặc dấu . ,. Trả về chữ đã sửa; null nếu không phải trường hợp này.
     */
    static String numericFix(Tok t) {
        int[] cps = t.cps;
        int a = t.uStart[t.pre], b = t.uStart[t.post];
        int pre = 0;
        while (a + pre < b && pre < 2 && cps[a + pre] >= 'A' && cps[a + pre] <= 'Z' && cps[a + pre] != 'I' && cps[a + pre] != 'O') pre++;
        int from = a + pre;
        if (from >= b) return null;
        int real = 0, conf = 0;
        for (int i = from; i < b; i++) {
            int c = cps[i];
            if (c >= '0' && c <= '9') real++;
            else if (c == 'I' || c == 'l' || c == 'O') conf++;
            else if (c != '.' && c != ',') return null;
        }
        if (real == 0 || conf == 0 || cps[from] == '.' || cps[from] == ',') return null;
        for (int i = from; i < b; i++) {
            int c = cps[i];
            if (c != 'I' && c != 'l' && c != 'O') continue;
            boolean near = false;
            for (int d = -1; d <= 1; d += 2) {
                int j = i + d;
                if (j < from || j >= b) continue;
                int e = cps[j];
                if ((e >= '0' && e <= '9') || e == '.' || e == ',') near = true;
            }
            if (!near) return null;
        }
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < cps.length; i++) {
            int c = cps[i];
            if (i >= from && i < b && (c == 'I' || c == 'l')) c = '1';
            else if (i >= from && i < b && c == 'O') c = '0';
            sb.appendCodePoint(c);
        }
        return sb.toString();
    }

    // ================================================================== giải mã một đoạn dòng

    /** 100 log10 x (làm tròn, số nguyên; x >= 1). */
    static int log100(int x) {
        int add = 0;
        while (x > 100) {
            x = (x + 5) / 10;
            add += 100;
        }
        return LOG100[Math.max(x, 1)] + add;
    }

    /** Thưởng "bộ nhớ đệm" khi âm tiết s xuất hiện n lần ở chỗ khác trên trang có N từ tiếng Việt. */
    int cacheOf(int s, int n, int pageN) {
        if (s < 0 || n <= 0) return 0;
        int z = cost[s] - log100(Math.max(pageN, 20)) + log100(n);
        if (z <= 0) return 0;
        int g;
        if (z >= 400) g = z - 100;
        else {
            int i = z / 25, r = z - 25 * i;
            g = CACHE_G[i] + ((CACHE_G[i + 1] - CACHE_G[i]) * r + 12) / 25;
        }
        return Math.min(g, CACHE_MAX);
    }

    int cacheBonus(Tok t, int k, int[] seen) {
        int s = t.cSyl[k] >= 0 ? t.cSyl[k] : t.sid;
        if (s < 0) return 0;
        int c = cacheOf(s, seen[s] - (t.sid == s ? 1 : 0), seen[count]);
        // chính chữ đọc được lặp lại ở chỗ khác: thường là cùng một lỗi đọc của bộ nhận dạng trên cùng một chữ in (bảng có
        // hàng lặp lại) chứ không phải bằng chứng độc lập -> thưởng ít
        if (s == t.sid) c = Math.min(c, CACHE_KEEP_MAX);
        return c;
    }

    static int sylOf(Tok t, int k) {
        return t.cSyl[k] >= 0 ? t.cSyl[k] : t.sid;
    }

    /** Mức từ ghép của hai từ liền nhau với các ứng viên đã chọn (0 nếu có dấu câu ở giữa). */
    int edge(Tok a, int ka, Tok b, int kb) {
        if (a.puncAfter || b.puncBefore) return 0;
        return pairLevel(sylOf(a, ka), sylOf(b, kb));
    }

    /**
     * Viterbi trên ts[from, to); lặp lại khi có từ bị buộc giữ nguyên (phương án đổi không đủ chắc chắn). before, after: âm
     * tiết ở mép dòng trên / dòng dưới (edgeSyl).
     */
    void decode(Tok[] ts, int from, int to, int[] seen, int before, int after) {
        int n = to - from;
        for (int round = 0; round < 6; round++) {
            int[][] dp = new int[n][], back = new int[n][];
            for (int i = 0; i < n; i++) {
                Tok t = ts[from + i];
                dp[i] = new int[t.nc];
                back[i] = new int[t.nc];
                for (int k = 0; k < t.nc; k++) {
                    if (t.forced && t.cSyl[k] >= 0) {
                        dp[i][k] = Integer.MAX_VALUE / 2;
                        continue;
                    }
                    int node = t.cCost[k] - cacheBonus(t, k, seen);
                    if (i == 0) {
                        dp[i][k] = node;
                        back[i][k] = -1;
                        continue;
                    }
                    Tok p = ts[from + i - 1];
                    int bestV = Integer.MAX_VALUE, bestJ = 0;
                    for (int j = 0; j < p.nc; j++) {
                        if (dp[i - 1][j] >= Integer.MAX_VALUE / 2) continue;
                        int v = dp[i - 1][j] - PAIR[edge(p, j, t, k)];
                        if (v < bestV) {
                            bestV = v;
                            bestJ = j;
                        }
                    }
                    dp[i][k] = bestV >= Integer.MAX_VALUE / 2 ? Integer.MAX_VALUE / 2 : bestV + node;
                    back[i][k] = bestJ;
                }
            }
            int last = 0;
            for (int k = 1; k < ts[to - 1].nc; k++) if (dp[n - 1][k] < dp[n - 1][last]) last = k;
            for (int i = n - 1; i >= 0; i--) {
                ts[from + i].choice = last;
                if (i > 0) last = back[i][last];
            }
            // từ có trong từ điển chỉ đổi khi chắc chắn
            boolean changed = false;
            for (int i = 0; i < n; i++) {
                Tok t = ts[from + i];
                int k = t.choice;
                if (t.cSyl[k] < 0 || t.forced) continue;
                int keep = keepIndex(t);
                Tok p = i > 0 ? ts[from + i - 1] : null, q = i + 1 < n ? ts[from + i + 1] : null;
                int[] pv = t.status == ST_VALID ? PAIR_GATE : PAIR;
                int pk = p != null ? pv[edge(p, p.choice, t, k)] : 0, qk = q != null ? pv[edge(t, k, q, q.choice)] : 0;
                int pKeep = p != null ? pv[edge(p, p.choice, t, keep)] : 0, qKeep = q != null ? pv[edge(t, keep, q, q.choice)] : 0;
                if (t.status == ST_VALID) {
                    // âm tiết bên cạnh đã thuộc từ ghép khác với âm tiết kế tiếp của nó (kể cả qua chỗ xuống dòng) thì không làm
                    // chứng cho phương án mới: hai từ ghép không chồng lên nhau ("dán nhãn tài sản": "tài" thuộc "tài sản",
                    // không phải "nhân tài")
                    if (pk > 0 && (i > 1 ? edge(ts[from + i - 2], ts[from + i - 2].choice, p, p.choice) >= 2
                            : from + i == 1 && !p.puncBefore && pairLevel(before, sylOf(p, p.choice)) >= 2)) pk = 0;
                    if (qk > 0 && (i + 2 < n ? edge(q, q.choice, ts[from + i + 2], ts[from + i + 2].choice) >= 2
                            : from + i + 2 == ts.length && !q.puncAfter && pairLevel(sylOf(q, q.choice), after) >= 2)) qk = 0;
                }
                int costNew = t.cCost[k] - cacheBonus(t, k, seen) - pk - qk;
                int costKeep = t.cCost[keep] - cacheBonus(t, keep, seen) - pKeep - qKeep;
                boolean ok;
                if (t.status == ST_VALID) {
                    // ngữ cảnh (từ ghép với âm tiết bên cạnh, có ở chỗ khác trên trang) phải nghiêng hẳn về phương án mới; âm
                    // tiết đọc được rất hiếm thì chỉ cần lỗi đọc nhẹ (mất / gộp dấu). Từ viết hoa chữ đầu đứng cạnh từ viết
                    // hoa chữ đầu khác là tên riêng ("Nguyễn Văn An"): giữ nguyên — kể cả khi từ bên cạnh không có trong từ điển
                    // (địa danh "Séo Lủng" trên trang có "LŨNG CÚ": "Séo" ngoài từ điển, "Lủng" không được đổi theo từ lặp lại).
                    int cache = cacheBonus(t, k, seen) - cacheBonus(t, keep, seen);
                    int ctx = pk + qk - pKeep - qKeep + cache;
                    boolean rare = cost[t.sid] >= RARE && t.cCost[k] - cost[t.cSyl[k]] <= RARE_CHANNEL && !t.cap;
                    boolean name = t.casePat == CASE_TITLE && ((p != null && p.casePat == CASE_TITLE)
                            || (q != null && q.casePat == CASE_TITLE) || besideInitial(ts, from + i));
                    // chữ đọc được đã là TỪ GHÉP (có ở cả hai từ điển) với chữ ĐỌC ĐƯỢC bên cạnh: cả hai đúng chính tả. Không có
                    // phép kiểm này thì hai âm tiết hiếm của một từ láy cùng bị đổi — phương án mới của từ này xoá mất ngữ cảnh
                    // "giữ nguyên" của từ kia ("bụ bẫm" -> "bu bấm", "móm mém" -> "món mềm", "lẫm chẫm" -> "lầm chấm").
                    boolean pairOrig = (p != null && edge(p, keepIndex(p), t, keep) >= 2) || (q != null && edge(t, keep, q, keepIndex(q)) >= 2)
                            || (from + i == 0 && !t.puncBefore && pairLevel(before, t.sid) >= 2)
                            || (from + i + 1 == ts.length && !t.puncAfter && pairLevel(t.sid, after) >= 2);
                    ok = !name && !pairOrig && costKeep - costNew >= MARGIN_VALID && (ctx >= CTX_SUPPORT || cache >= CACHE_SUPPORT || rare);
                } else {
                    // từ viết hoa đúng hình dạng âm tiết mà từ điển không có thường là tên riêng ("ĐOA" của "ĐẮK ĐOA"): chỉ
                    // đổi thành âm tiết hay gặp ("PHIỆU" -> "PHIẾU"), không thành âm tiết hiếm ("ĐỌA")
                    ok = costNew < costKeep && !(t.cap && t.status == ST_UNKNOWN && cost[t.cSyl[k]] > CAP_FREQ);
                    if (ok && speculative(t, k)) {
                        // phương án phỏng đoán: cần từ ghép với âm tiết bên cạnh mà âm tiết đó không phải cũng do phỏng
                        // đoán mà ra ("Đắk Lắk" không thành "Đã Là" vì hai phương án tự làm ngữ cảnh cho nhau); chữ viết
                        // thường thì có ở chỗ khác trên trang cũng tính. Từ viết hoa đúng hình dạng âm tiết hoặc phải bớt /
                        // thêm chữ cái: từ ghép phải có ở cả hai từ điển (từ điển một phía có cả địa danh: "Bắc An",
                        // "Xuân Yên"). Vừa bớt chữ cái vừa bỏ dấu đã đọc được ("Kạn" -> "An"): không bao giờ.
                        int fl = t.cFlag[k];
                        int g = from + i, sNew = t.cSyl[k];
                        int sup = 0;
                        if (g > 0 && !ts[g - 1].puncAfter && !t.puncBefore) sup += PAIR[pairLevel(solidSyl(ts[g - 1]), sNew)];
                        if (g + 1 < ts.length && !t.puncAfter && !ts[g + 1].puncBefore) sup += PAIR[pairLevel(sNew, solidSyl(ts[g + 1]))];
                        if (t.casePat == CASE_LOWER) sup += cacheBonus(t, k, seen) - cacheBonus(t, keep, seen);
                        boolean edit = (fl & (V_EDIT | V_INS)) != 0;
                        int need = t.cap && (t.status == ST_UNKNOWN || edit) ? PAIR[2] : CTX_SUPPORT;
                        ok = sup >= need && !(edit && (fl & V_LOSS) != 0);
                    }
                }
                if (!ok) {
                    t.forced = true;
                    changed = true;
                }
            }
            if (!changed) return;
        }
        // không ổn định sau nhiều vòng: giữ nguyên các từ có trong từ điển
        for (int i = 0; i < n; i++) {
            Tok t = ts[from + i];
            if (t.status == ST_VALID || t.forced) t.choice = keepIndex(t);
        }
    }

    /**
     * Ứng viên k của từ t là phương án PHỎNG ĐOÁN — tên riêng / địa danh / từ nước ngoài ngoài từ điển ("Đắk Lắk", "Bắc
     * Kạn", "Krông Pắc", "Ia Grai", "Pác Nặm", "Bru") trông y như chữ đọc sai kiểu đó, nên chỉ được chọn khi ngữ cảnh ủng
     * hộ (xem decode):
     * chữ đọc được phải "sạch" (không chữ lạ, tối đa một dấu thanh, hoa / thường đúng kiểu, không lẫn chữ số — chữ không
     * sạch chắc chắn là chữ hỏng: "Cáải", "sQUÁN", "Tön") và:
     *  - phải bớt một chữ cái ("Kạn" -> "An", "ôtô" -> "tô"), hoặc từ viết hoa phải thêm âm cuối ("Niê" -> "Niên");
     *  - "I hoa đầu từ là chữ l" ở chữ không dấu ("Ia" -> "là"; chữ có dấu thì không — "Iàm", "Iớn" không phải tên riêng);
     *  - từ viết hoa toàn bộ mà ứng viên ít dấu hơn chữ đọc được ("NẶM" -> "NĂM", "PẮC" -> "PÁC") hoặc phải thay chữ cái
     *    (chữ hoa L / I, M / N không giống nhau như chữ thường: "GLƠI" -> "GIỚI");
     *  - thay chữ cái ở chữ không dấu viết hoa ("Bru" -> "Bưu");
     *  - từ viết hoa chữ đầu đứng ở vị trí tên riêng ("bà Nặm", "Krông Pắc", "Nghiêm Xuân Yêm").
     * Giữ nguyên và âm tiết có trong từ điển (đã có điều kiện riêng) không phải phỏng đoán.
     */
    static boolean speculative(Tok t, int k) {
        if (t.cSyl[k] < 0 || t.status == ST_VALID || !t.clean) return false;
        int fl = t.cFlag[k];
        if ((fl & V_EDIT) != 0 || ((fl & V_INS) != 0 && t.cap)) return true;
        if ((fl & V_IL) != 0) return !t.marked;
        if (t.casePat == CASE_UPPER) return (fl & (V_LOSS | V_SUBST)) != 0;
        if ((fl & V_SUBST) != 0 && t.rescued && t.casePat != CASE_LOWER) return true;
        return t.casePat == CASE_TITLE && t.nameCtx;
    }

    /**
     * Âm tiết "chắc chắn" của một từ làm ngữ cảnh cho phương án phỏng đoán của từ bên cạnh: âm tiết đang chọn nếu nó không
     * phải cũng do phỏng đoán mà ra; từ có trong từ điển mà không có phương án nào khác thì chính nó; không có: -1.
     */
    static int solidSyl(Tok t) {
        if (t.kind != K_VIET) return t.sid;
        return speculative(t, t.choice) ? -1 : sylOf(t, t.choice);
    }

    static int keepIndex(Tok t) {
        for (int k = 0; k < t.nc; k++) if (t.cSyl[k] < 0) return k;
        return 0;
    }

    /** Chữ của từ khi chọn ứng viên k: dấu câu trước + âm tiết (đúng kiểu chữ, kiểu đặt dấu) + dấu câu sau. */
    String render(Tok t, int k) {
        int s = t.cSyl[k];
        int[] sl = lets[s];
        int n = sl.length;
        int T = tone[s], tp = tpos[s];
        int i = vStart[s], j = vEnd[s];
        if (!t.styleNew && j == n && j - i == 2 && oaLike(sl, i) && modOf(sl[i]) == 0 && modOf(sl[i + 1]) == 0) tp = i;
        StringBuilder sb = new StringBuilder(t.text.length() + 4);
        for (int q = 0; q < t.uStart[t.pre]; q++) sb.appendCodePoint(t.cps[q]);
        int cs = t.cCase[k];
        for (int q = 0; q < n; q++) {
            boolean up = cs == CASE_UPPER || (cs == CASE_TITLE && q == 0);
            sb.appendCodePoint(glyph(baseOf(sl[q]), modOf(sl[q]), q == tp ? T : 0, up));
        }
        for (int q = t.uStart[t.post]; q < t.cps.length; q++) sb.appendCodePoint(t.cps[q]);
        return sb.toString();
    }
}
