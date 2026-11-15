import vn.quettailieu.scanner.core.Enhancer;
import vn.quettailieu.scanner.core.Flatten;

import java.io.File;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

/**
 * EvalAdv <thư-mục> [tên-chứa...] : số đo giữ nội dung nhạt + độ sạch cho mọi wv_*.ppm (đáp án ở gt/):
 * chữ mờ (khung "faint" của đáp án; không có khung thì cả trang) so với "nắn + Thần kỳ": điểm Thần kỳ tối (<200) mà Làm phẳng
 * trắng (>=228); độ liền đường kẻ (hrule / vrule), nền bẩn, vùng nếp gấp.
 */
public class EvalAdv {
    public static void main(String[] a) throws Exception {
        File dir = new File(a[0]);
        String[] names = dir.list();
        Arrays.sort(names);
        File outDir = System.getProperty("dump") != null ? new File(System.getProperty("dump")) : null;
        if (outDir != null) outDir.mkdirs();
        for (String fn : names) {
            if (!fn.startsWith("wv_") || !fn.endsWith(".ppm")) continue;
            String name = fn.substring(0, fn.length() - 4);
            boolean sel = a.length < 2;
            for (int t = 1; t < a.length; t++) if (name.contains(a[t])) sel = true;
            if (!sel) continue;
            EvalFlatten.Page p = EvalFlatten.load(dir, name);
            List<int[]> faint = new ArrayList<>();
            for (String line : DumpCore.readLines(new File(dir, "gt/" + name + ".txt"))) {
                String[] t = line.trim().split(" ");
                if (t[0].equals("faint")) faint.add(new int[]{Integer.parseInt(t[1]), Integer.parseInt(t[2]), Integer.parseInt(t[3]), Integer.parseInt(t[4])});
            }
            int w = p.w, h = p.h, n = w * h;
            int[] out = p.px.clone(), ref = p.px.clone();
            Flatten.Field f = Flatten.apply(out, w, h);
            Enhancer.apply(ref, w, h, Enhancer.combine(new int[]{Enhancer.FLATTEN, Enhancer.MAGIC_PRO}));
            if (outDir != null) {
                DumpCore.writePPM(new File(outDir, name + "_out.ppm"), out, w, h);
                DumpCore.writePPM(new File(outDir, name + "_pro.ppm"), ref, w, h);
            }
            int[] farInk = EvalFlatten.inkNear(p, Math.max(4, Math.round(12f * Math.max(w, h) / 1400f)));
            int[] fl = new int[n];
            for (int i = 0; i < n; i++) fl[i] = EvalFlatten.lum(p.flat[i]);
            int tb = Math.max(2, Math.round(4f * Math.max(w, h) / 1400f));
            boolean[][] covH = new boolean[p.hrule.size()][], covV = new boolean[p.vrule.size()][];
            for (int r = 0; r < covH.length; r++) covH[r] = new boolean[Math.max(1, p.hrule.get(r)[2] - p.hrule.get(r)[1] + 1)];
            for (int r = 0; r < covV.length; r++) covV[r] = new boolean[Math.max(1, p.vrule.get(r)[2] - p.vrule.get(r)[1] + 1)];
            int ink = 0, lost = 0, fink = 0, flost = 0, paper = 0, dirt = 0, regP = 0, regD = 0;
            for (int v = 0; v < h; v++) {
                for (int u = 0; u < w; u++) {
                    int i = v * w + u;
                    int ol = EvalFlatten.lum(out[i]), rl = EvalFlatten.lum(ref[i]);
                    boolean in = u > 3 && v > 3 && u < w - 4 && v < h - 4;
                    if (in && rl < 200) { ink++; if (ol >= 228) lost++; }
                    float[] s = EvalFlatten.source(f, u, v);
                    float[] g = EvalFlatten.flatPos(p, s[0], s[1]);
                    if (g == null) continue;
                    int gx = Math.round(g[0]), gy = Math.round(g[1]);
                    if (gx < 3 || gy < 3 || gx >= w - 3 || gy >= h - 3) continue;
                    if (in && rl < 200) {
                        boolean fb = false;
                        for (int[] b : faint) if (gx >= b[0] && gx <= b[2] && gy >= b[1] && gy <= b[3]) { fb = true; break; }
                        if (fb) { fink++; if (ol >= 228) flost++; }
                    }
                    if (ol < 215) {
                        for (int r = 0; r < covH.length; r++) {
                            int[] hr = p.hrule.get(r);
                            if (Math.abs(gy - hr[0]) <= tb && gx >= hr[1] && gx <= hr[2]) covH[r][gx - hr[1]] = true;
                        }
                        for (int r = 0; r < covV.length; r++) {
                            int[] vr = p.vrule.get(r);
                            if (Math.abs(gx - vr[0]) <= tb && gy >= vr[1] && gy <= vr[2]) covV[r][gy - vr[1]] = true;
                        }
                    }
                    int mn = 255;
                    for (int dy = -3; dy <= 3; dy++) for (int dx = -3; dx <= 3; dx++) mn = Math.min(mn, fl[(gy + dy) * w + gx + dx]);
                    if (mn >= 245) {
                        paper++;
                        boolean d = ol < 215;
                        if (d) dirt++;
                        if (farInk[gy * w + gx] == 0 && EvalFlatten.inRegions(p, gx, gy)) { regP++; if (d) regD++; }
                    }
                }
            }
            float worst = 1f, sum = 0f;
            int nr = 0;
            String worstAt = "";
            for (int pass = 0; pass < 2; pass++) {
                boolean[][] cv = pass == 0 ? covH : covV;
                for (int r = 0; r < cv.length; r++) {
                    int[] rr = pass == 0 ? p.hrule.get(r) : p.vrule.get(r);
                    int tot = 0, on = 0;
                    for (int t = 0; t < cv[r].length; t++) {
                        int along = rr[1] + t;
                        int gxx = pass == 0 ? along : rr[0], gyy = pass == 0 ? rr[0] : along;
                        if (gxx < 3 || gyy < 3 || gxx >= w - 3 || gyy >= h - 3) continue;
                        tot++;
                        if (cv[r][t]) on++;
                    }
                    if (tot < 20) continue;
                    float c = on / (float) tot;
                    sum += c; nr++;
                    if (c < worst) { worst = c; worstAt = (pass == 0 ? "y=" : "x=") + rr[0]; }
                }
            }
            System.out.printf(Locale.US, "%-24s %s | mực mất %5.2f%% (%d/%d)%s | kẻ liền %s | nền bẩn %.2f%% vùng nếp %.2f%% (%d/%d)%n", name,
                    f == null ? "không nắn " : String.format(Locale.US, "dịch %5.1f", f.maxShift), 100.0 * lost / Math.max(1, ink), lost, ink,
                    faint.isEmpty() ? "" : String.format(Locale.US, ", chữ mờ mất %5.2f%% (%d/%d)", 100.0 * flost / Math.max(1, fink), flost, fink),
                    nr == 0 ? "-" : String.format(Locale.US, "thấp nhất %.1f%% (%s) TB %.1f%%", 100f * worst, worstAt, 100f * sum / nr),
                    100.0 * dirt / Math.max(1, paper), 100.0 * regD / Math.max(1, regP), regD, regP);
        }
    }
}
