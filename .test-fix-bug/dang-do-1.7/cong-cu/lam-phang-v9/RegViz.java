import vn.quettailieu.scanner.core.DirtBridge;
import vn.quettailieu.scanner.core.Flatten;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * RegViz <thư-mục-ảnh> <tên> <thư-mục-ra> : chạy Làm phẳng từng bước, tô các điểm "vệt nếp gấp còn lại" (theo đúng cách đếm
 * của EvalFlatten) và các ô vết bẩn; in danh sách cụm còn lại.
 */
public class RegViz {
    public static void main(String[] a) throws Exception {
        File dir = new File(a[0]);
        String name = a[1];
        File outDir = new File(a[2]);
        outDir.mkdirs();
        EvalFlatten.Page p = EvalFlatten.load(dir, name);
        int w = p.w, h = p.h, n = w * h;
        DirtBridge b = DirtBridge.run(p.px, w, h);
        Flatten.Field f = b.field;
        int[] out = a.length > 3 ? DumpCore.readPPM(new File(a[3]))[1] : b.out;
        String tag = a.length > 4 ? a[4] : "";
        int[] farInk = EvalFlatten.inkNear(p, Math.max(4, Math.round(12f * Math.max(w, h) / 1400f)));
        int[] fl = new int[n];
        for (int i = 0; i < n; i++) fl[i] = EvalFlatten.lum(p.flat[i]);
        byte[] cat = new byte[n]; // 1 = bẩn trong vùng nếp (đếm), 2 = bẩn ngoài vùng, 3 = vùng nếp sạch
        int regP = 0, regD = 0, paper = 0, dirt = 0;
        for (int v = 0; v < h; v++) {
            for (int u = 0; u < w; u++) {
                float[] s = EvalFlatten.source(f, u, v);
                float[] g = EvalFlatten.flatPos(p, s[0], s[1]);
                if (g == null) continue;
                int gx = Math.round(g[0]), gy = Math.round(g[1]);
                if (gx < 3 || gy < 3 || gx >= w - 3 || gy >= h - 3) continue;
                int ol = EvalFlatten.lum(out[v * w + u]);
                int mn = 255;
                for (int dy = -3; dy <= 3; dy++) for (int dx = -3; dx <= 3; dx++) mn = Math.min(mn, fl[(gy + dy) * w + gx + dx]);
                if (mn >= 245) {
                    paper++;
                    boolean d = ol < 215;
                    if (d) dirt++;
                    if (farInk[gy * w + gx] == 0 && EvalFlatten.inRegions(p, gx, gy)) {
                        regP++;
                        if (d) { regD++; cat[v * w + u] = 1; } else cat[v * w + u] = 3;
                    } else if (d) cat[v * w + u] = 2;
                }
            }
        }
        System.out.printf(Locale.US, "%s: hc=%.1f d=%d field=%s | paper %d dirt %d (%.2f%%) | regP %d regD %d (%.2f%%)%n", name, b.hc, b.d, f != null,
                paper, dirt, 100.0 * dirt / Math.max(1, paper), regP, regD, 100.0 * regD / Math.max(1, regP));
        // cụm điểm bẩn trong vùng nếp
        boolean[] seen = new boolean[n];
        int[] q = new int[n];
        List<int[]> comps = new ArrayList<>();
        for (int s0 = 0; s0 < n; s0++) {
            if (cat[s0] != 1 || seen[s0]) continue;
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
                    if (cat[j] == 1 && !seen[j]) { seen[j] = true; q[tail++] = j; }
                }
            }
            comps.add(new int[]{tail, x0, y0, x1, y1});
        }
        comps.sort((c1, c2) -> c2[0] - c1[0]);
        for (int[] c : comps) {
            if (c[0] < 4) break;
            System.out.printf(Locale.US, "  cụm %4d điểm  x %d..%d y %d..%d (%.1f x %.1f cỡ chữ)%n", c[0], c[1], c[3], c[2], c[4],
                    (c[3] - c[1] + 1) / b.hc, (c[4] - c[2] + 1) / b.hc);
        }
        // ảnh: nền = lq (ảnh đã nắn, chuẩn hoá), ô vết bẩn tô lục, điểm keep==2 giữ xám đậm, bẩn còn lại trong vùng nếp đỏ, ngoài vùng cam
        int d = b.d, bw = (w + d - 1) / d;
        BufferedImage im = new BufferedImage(w, h, BufferedImage.TYPE_INT_RGB), im2 = new BufferedImage(w, h, BufferedImage.TYPE_INT_RGB);
        for (int i = 0; i < n; i++) {
            int x = i % w, y = i / w;
            int g = b.lq[i] & 255;
            int r = g, gg = g, bl = g;
            boolean dz = b.dirt != null && b.dirt[(y / d) * bw + x / d] != 0;
            if (b.keep2[i] == 2) { r = g / 2; gg = g / 2; bl = g / 2; }
            else if (b.keep2[i] == 1) { r = g; gg = g; bl = Math.max(0, g - 50); }
            else if (dz) { r = Math.max(0, g - 70); gg = g; bl = Math.max(0, g - 70); }
            im.setRGB(x, y, (r << 16) | (gg << 8) | bl);
            int o = out[i];
            if (cat[i] == 1) o = 0xFF0000;
            else if (cat[i] == 2) o = 0xFF9000;
            else if (cat[i] == 3) o = (o & 0xFFFFFF) == 0xFFFFFF ? 0xE0F0FF : o;
            im2.setRGB(x, y, o & 0xFFFFFF);
        }
        ImageIO.write(im, "png", new File(outDir, name + tag + "_mask.png"));
        ImageIO.write(im2, "png", new File(outDir, name + tag + "_res.png"));
    }
}
