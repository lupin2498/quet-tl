import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** DiffOut <a.ppm> <b.ppm> [ngưỡng=215] : cụm điểm tối ở A mà không tối ở B, và ngược lại. */
public class DiffOut {
    public static void main(String[] a) throws Exception {
        int[][] ra = DumpCore.readPPM(new File(a[0])), rb = DumpCore.readPPM(new File(a[1]));
        int w = ra[0][0], h = ra[0][1], n = w * h;
        int th = a.length > 2 ? Integer.parseInt(a[2]) : 215;
        for (int pass = 0; pass < 2; pass++) {
            int[] A = pass == 0 ? ra[1] : rb[1], B = pass == 0 ? rb[1] : ra[1];
            boolean[] m = new boolean[n];
            int tot = 0;
            for (int i = 0; i < n; i++) {
                m[i] = EvalFlatten.lum(A[i]) < th && EvalFlatten.lum(B[i]) >= th;
                if (m[i]) tot++;
            }
            System.out.printf(Locale.US, "%s tối, %s không: %d điểm%n", pass == 0 ? "A" : "B", pass == 0 ? "B" : "A", tot);
            boolean[] seen = new boolean[n];
            int[] q = new int[n];
            List<int[]> comps = new ArrayList<>();
            for (int s0 = 0; s0 < n; s0++) {
                if (!m[s0] || seen[s0]) continue;
                int head = 0, tail = 0;
                q[tail++] = s0; seen[s0] = true;
                int x0 = w, x1 = -1, y0 = h, y1 = -1;
                while (head < tail) {
                    int i = q[head++];
                    int x = i % w, y = i / w;
                    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
                    for (int dy = -2; dy <= 2; dy++) for (int dx = -2; dx <= 2; dx++) {
                        int xx = x + dx, yy = y + dy;
                        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
                        int j = yy * w + xx;
                        if (m[j] && !seen[j]) { seen[j] = true; q[tail++] = j; }
                    }
                }
                comps.add(new int[]{tail, x0, y0, x1, y1});
            }
            comps.sort((c1, c2) -> c2[0] - c1[0]);
            int shown = 0;
            for (int[] c : comps) {
                if (c[0] < 6 || shown++ > 40) break;
                System.out.printf(Locale.US, "  cụm %5d điểm  x %d..%d y %d..%d%n", c[0], c[1], c[3], c[2], c[4]);
            }
        }
    }
}
