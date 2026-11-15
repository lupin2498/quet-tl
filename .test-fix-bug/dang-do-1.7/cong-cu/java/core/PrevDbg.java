package vn.quettailieu.scanner.core;

import java.io.File;

/** So ảnh xem trước (không nắn) đã nắn theo trường của kết quả với kết quả lọc đầy đủ. PrevDbg <thư-mục-rt> <tên...> */
public class PrevDbg {
    static int lum(int c) { return (299 * ((c >> 16) & 255) + 587 * ((c >> 8) & 255) + 114 * (c & 255)) / 1000; }
    public static void main(String[] a) throws Exception {
        for (int t = 1; t < a.length; t++) {
            int[][] r = FlatDbg.readPPM(new File(a[0], a[t] + ".ppm"));
            int w = r[0][0], h = r[0][1];
            int[] full = r[1].clone(), prev = r[1].clone();
            Flatten.Field f = Flatten.apply(full, w, h);
            Enhancer.apply(prev, w, h, Enhancer.FLATTEN, false);
            if (f != null) Flatten.remap(prev, w, h, f);
            int n = w * h, d16 = 0, d48 = 0, d96 = 0, inkF = 0, inkP = 0, inkBoth = 0;
            for (int i = 0; i < n; i++) {
                int lf = lum(full[i]), lp = lum(prev[i]);
                int d = Math.abs(lf - lp);
                if (d > 16) d16++;
                if (d > 48) d48++;
                if (d > 96) d96++;
                if (lf < 128) inkF++;
                if (lp < 128) inkP++;
                if (lf < 128 && lp < 128) inkBoth++;
            }
            System.out.printf("%s: trường=%s dịch=%.2f | lệch >16: %.3f%% >48: %.3f%% >96: %.3f%% | mực kết quả %d, xem trước %d, chung %d (%.1f%%)%n", a[t],
                    f != null, f == null ? 0f : f.maxShift, 100.0 * d16 / n, 100.0 * d48 / n, 100.0 * d96 / n, inkF, inkP, inkBoth, 100.0 * inkBoth / Math.max(1, Math.max(inkF, inkP)));
        }
    }
}
