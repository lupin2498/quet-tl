import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.PrintWriter;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

import vn.quettailieu.scanner.core.DocDetector;
import vn.quettailieu.scanner.core.Enhancer;
import vn.quettailieu.scanner.core.Geom;
import vn.quettailieu.scanner.core.PdfWriter;
import vn.quettailieu.scanner.core.Retouch;

/**
 * Kết quả đối chứng của bản JVM cho kiểm thử lõi web (web/tests/core/dump.mjs chạy cùng các phép trên core.js; so bằng
 * web/tests/core/compare.py). Cách chạy: java -cp <lớp-lõi> RefCore <thư-mục-ảnh-ppm> <thư-mục-kết-quả>
 * Mỗi ảnh <tên>.ppm: tìm mép, nắn phẳng, từng bộ lọc (+ 2 tập kết hợp), xoá thông minh, dò ngón tay; cuối cùng một file PDF.
 */
public class RefCore {
    static final int[] MODES = {1, 2, 3, 4, 5, 6, 7, 8, 9, Enhancer.COMBO | (1 << 9) | (1 << 5), Enhancer.COMBO | (1 << 8) | (1 << 6) | (1 << 4)};

    static int[] readPpm(File f, int[] wh) throws IOException {
        byte[] d = Files.readAllBytes(f.toPath());
        int p = 2, n = 0;
        int[] vals = new int[3];
        while (n < 3) {
            while (d[p] == ' ' || d[p] == '\n' || d[p] == '\r' || d[p] == '\t') p++;
            if (d[p] == '#') {
                while (d[p] != '\n') p++;
                continue;
            }
            int v = 0;
            while (d[p] >= '0' && d[p] <= '9') v = v * 10 + (d[p++] - '0');
            vals[n++] = v;
        }
        p++;
        int w = vals[0], h = vals[1];
        int[] px = new int[w * h];
        for (int i = 0; i < w * h; i++, p += 3) px[i] = 0xFF000000 | ((d[p] & 255) << 16) | ((d[p + 1] & 255) << 8) | (d[p + 2] & 255);
        wh[0] = w;
        wh[1] = h;
        return px;
    }

    static void raw(File f, int[] px) throws IOException {
        ByteBuffer bb = ByteBuffer.allocate(px.length * 4).order(ByteOrder.LITTLE_ENDIAN);
        bb.asIntBuffer().put(px);
        Files.write(f.toPath(), bb.array());
    }

    /** Các nét xoá cố định (toạ độ chuẩn hoá): bút, chữ nhật, thần kỳ, xoá văn bản, viết tay. */
    static List<Retouch.Op> ops() {
        List<Retouch.Op> o = new ArrayList<>();
        o.add(new Retouch.Op(Retouch.PEN, 0.03f, new float[]{0.20f, 0.20f, 0.45f, 0.24f, 0.60f, 0.21f}));
        o.add(new Retouch.Op(Retouch.RECT, 0f, new float[]{0.55f, 0.55f, 0.80f, 0.55f, 0.80f, 0.70f, 0.55f, 0.70f}));
        o.add(new Retouch.Op(Retouch.MAGIC, 0.025f, new float[]{0.30f, 0.80f, 0.40f, 0.82f}));
        o.add(new Retouch.Op(Retouch.TEXT, 0.04f, new float[]{0.15f, 0.40f, 0.50f, 0.41f}));
        o.add(new Retouch.Op(Retouch.HAND, 0f, new float[0]));
        return o;
    }

    public static void main(String[] a) throws Exception {
        File in = new File(a[0]), out = new File(a[1]);
        out.mkdirs();
        long t0 = System.currentTimeMillis();
        int images = 0;
        String[] names = in.list();
        Arrays.sort(names);
        PrintWriter pw = new PrintWriter(new File(out, "results.txt"), "UTF-8");
        for (String n : names) {
            if (!n.endsWith(".ppm")) continue;
            images++;
            String name = n.substring(0, n.length() - 4);
            int[] wh = new int[2];
            int[] src = readPpm(new File(in, n), wh);
            int w = wh[0], h = wh[1];
            DocDetector.Result r = DocDetector.detect(src.clone(), w, h);
            StringBuilder sb = new StringBuilder("det " + name + " " + w + " " + h);
            float[] q = r == null ? null : r.quad;
            if (q == null) sb.append(" none");
            else for (float v : q) sb.append(String.format(Locale.US, " %.3f", v));
            pw.println(sb);
            if (name.startsWith("edge_")) continue; // make_edge_scenes.py --ppm: chỉ so bộ tìm mép
            float[] wq = q != null && Geom.isConvex(q) ? q : Geom.fullQuad(w, h);
            int[] os = Geom.outputSize(wq, w, h, -1, true, 900);
            int[] warped = Geom.warp(src, w, h, wq, os[0], os[1]);
            pw.println("warp " + name + " " + os[0] + " " + os[1]);
            raw(new File(out, name + ".warp.raw"), warped);
            for (int m : MODES) {
                int[] px = src.clone();
                Enhancer.apply(px, w, h, m, true);
                raw(new File(out, name + ".f" + m + ".raw"), px);
            }
            int[] px = src.clone();
            Enhancer.apply(px, w, h, Enhancer.FLATTEN, false);
            raw(new File(out, name + ".f9ng.raw"), px);
            px = src.clone();
            Retouch.applyErase(px, w, h, ops());
            raw(new File(out, name + ".erase.raw"), px);
            pw.println("finger " + name + " " + (Retouch.hasFinger(src.clone(), w, h) ? 1 : 0));
            pw.println("size " + name + " " + w + " " + h);
        }
        pw.close();
        // PDF từ các file JPEG có trong thư mục (theo thứ tự tên), cả ba khổ giấy
        List<byte[]> jpegs = new ArrayList<>();
        for (String n : names) if (n.endsWith(".jpg")) jpegs.add(Files.readAllBytes(new File(in, n).toPath()));
        if (!jpegs.isEmpty()) {
            for (int m = 0; m < 3; m++) {
                FileOutputStream fo = new FileOutputStream(new File(out, "all." + m + ".pdf"));
                fo.write(PdfWriter.toBytes(jpegs, m, "Biên bản thử nghiệm số 12 — ấệữ"));
                fo.close();
            }
        }
        System.out.println("JVM (ảnh): " + images + " ảnh, " + (jpegs.isEmpty() ? "không có" : "3") + " PDF từ " + jpegs.size()
            + " ảnh JPEG, " + (System.currentTimeMillis() - t0) + " ms");
    }
}
