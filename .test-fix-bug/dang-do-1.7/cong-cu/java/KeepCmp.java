import vn.quettailieu.scanner.core.*;
import java.io.File;
import java.util.Locale;

/**
 * KeepCmp <thư-mục> <tên...> : so Làm phẳng với "nắn + Thần kỳ" trên cùng ảnh — mọi nét tối của Thần kỳ (lum < 200) phải
 * còn trên Làm phẳng (lum < 228), như EvalKeep nhưng cho cả trang có nắn (so trên ảnh đã nắn bằng cùng trường).
 */
public class KeepCmp {
    static int lum(int c) { return (299 * ((c >> 16) & 255) + 587 * ((c >> 8) & 255) + 114 * (c & 255)) / 1000; }
    public static void main(String[] a) throws Exception {
        for (int t = 1; t < a.length; t++) {
            int[][] r = DumpCore.readPPM(new File(a[0], a[t] + ".ppm"));
            int w = r[0][0], h = r[0][1];
            int[] f = r[1].clone(), m = r[1].clone();
            Flatten.Field fl = Flatten.apply(f, w, h);
            Enhancer.apply(m, w, h, Enhancer.combine(new int[]{Enhancer.FLATTEN, Enhancer.MAGIC_PRO}));
            int n = w * h, ink = 0, lost = 0, extra = 0, dark = 0;
            for (int i = 0; i < n; i++) {
                int x = i % w, y = i / w;
                if (x <= 3 || y <= 3 || x >= w - 4 || y >= h - 4) continue;
                int lm = lum(m[i]), lf = lum(f[i]);
                if (lm < 200) { ink++; if (lf >= 228) lost++; }
                if (lf < 200) { dark++; if (lm >= 228) extra++; }
            }
            System.out.printf(Locale.US, "%-18s %dx%d nắn=%s | nét Thần kỳ %d, mất trên Làm phẳng %d (%.2f%%) | nét Làm phẳng %d, không có ở Thần kỳ %d%n",
                    a[t], w, h, fl != null, ink, lost, 100.0 * lost / Math.max(1, ink), dark, extra);
            if (a[0].length() > 0 && System.getProperty("dump") != null) {
                DumpCore.writePPM(new File(System.getProperty("dump"), a[t] + "_flat.ppm"), f, w, h);
                DumpCore.writePPM(new File(System.getProperty("dump"), a[t] + "_pro.ppm"), m, w, h);
            }
        }
    }
}
