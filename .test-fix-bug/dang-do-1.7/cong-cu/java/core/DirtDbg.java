package vn.quettailieu.scanner.core;

import java.io.File;

/** DirtDbg <in.ppm> <x0> <y0> <x1> <y1> : in các thành phần ngoài mặt nạ giữ (ảnh đã nắn) cắt khung cho trước. */
public class DirtDbg {
    public static void main(String[] a) throws Exception {
        int[][] r = FlatDbg.readPPM(new File(a[0]));
        int w = r[0][0], h = r[0][1];
        int[] px = r[1];
        int X0 = Integer.parseInt(a[1]), Y0 = Integer.parseInt(a[2]), X1 = Integer.parseInt(a[3]), Y1 = Integer.parseInt(a[4]);
        Retouch.removeFingers(px, w, h);
        Flatten.Prep pr = Flatten.prepare(px, w, h, true, true);
        if (pr.field != null) Flatten.remap(px, w, h, pr.field, pr.keep);
        int n = w * h;
        Enhancer.Bg bg = Enhancer.backgroundFine(px, w, h, null);
        byte[] lq = new byte[n], cls = new byte[n];
        Flatten.normalize(px, w, h, bg, lq, cls);
        int tq = Flatten.thresholds(lq, w, h)[0];
        Flatten.Analysis an = pr.field != null ? Flatten.analyze(lq, w, h, tq, true) : pr.an;
        float hc = an.hc > 0f ? an.hc * an.k : Math.max(w, h) / 90f;
        System.out.printf("hc=%.1f d=%d%n", hc, Flatten.cleanBlock(w, h));
        byte[] keep = pr.keep;
        // thành phần (điểm ảnh, d = 1) của M0 trong khung
        boolean[] m0 = new boolean[n];
        for (int i = 0; i < n; i++) m0[i] = (lq[i] & 255) < Flatten.LOOSE_Q && keep[i] == 0;
        boolean[] seen = new boolean[n];
        int[] q = new int[n];
        for (int s = 0; s < n; s++) {
            if (!m0[s] || seen[s]) continue;
            int head = 0, tail = 0;
            q[tail++] = s; seen[s] = true;
            int minX = w, maxX = -1, minY = h, maxY = -1;
            long sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
            while (head < tail) {
                int i = q[head++];
                int x = i % w, y = i / w;
                minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
                sx += x; sy += y; sxx += (long) x * x; syy += (long) y * y; sxy += (long) x * y;
                for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) {
                    int xx = x + dx, yy = y + dy;
                    if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
                    int j = yy * w + xx;
                    if (m0[j] && !seen[j]) { seen[j] = true; q[tail++] = j; }
                }
            }
            if (maxX < X0 || minX > X1 || maxY < Y0 || minY > Y1 || tail < 8) continue;
            double nq = tail, mx = sx / nq, my = sy / nq;
            double cxx = sxx / nq - mx * mx, cyy = syy / nq - my * my, cxy = sxy / nq - mx * my;
            double tr = cxx + cyy, det = cxx * cyy - cxy * cxy, disc = Math.sqrt(Math.max(0, tr * tr * 0.25 - det));
            double l1 = tr * 0.5 + disc, l2 = Math.max(tr * 0.5 - disc, 0.0833);
            int cw = maxX - minX + 1, ch = maxY - minY + 1;
            boolean horiz = cw >= ch;
            double den = horiz ? l1 - cyy : l1 - cxx;
            System.out.printf("  cụm %d điểm, khung x %d..%d y %d..%d (%dx%d = %.1f x %.1f cỡ chữ), sigma hẹp %.2f px (ngưỡng %.2f), dốc %.3f%n", tail, minX, maxX, minY, maxY,
                    cw, ch, cw / hc, ch / hc, Math.sqrt(l2), 0.15 * hc, cxy / den);
        }
    }
}
