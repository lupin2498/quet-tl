package vn.quettailieu.scanner.core;

import java.io.File;
import java.io.FileOutputStream;
import java.io.BufferedOutputStream;

/** Gỡ rối Flatten: chạy từng bước của apply() và ghi ảnh trung gian (PPM / PGM). FlatDbg <in.ppm> <thư-mục-ra> */
public class FlatDbg {
    static int[][] readPPM(File f) throws Exception {
        java.io.DataInputStream in = new java.io.DataInputStream(new java.io.BufferedInputStream(new java.io.FileInputStream(f)));
        String[] tok = new String[4];
        int n = 0;
        StringBuilder sb = new StringBuilder();
        while (n < 4) {
            int c = in.read();
            if (c == '#') { while (c != '\n') c = in.read(); continue; }
            if (c == ' ' || c == '\n' || c == '\r' || c == '\t') { if (sb.length() > 0) { tok[n++] = sb.toString(); sb.setLength(0); } continue; }
            sb.append((char) c);
        }
        int w = Integer.parseInt(tok[1]), h = Integer.parseInt(tok[2]);
        byte[] b = new byte[w * h * 3];
        in.readFully(b);
        in.close();
        int[] px = new int[w * h];
        for (int i = 0; i < w * h; i++) px[i] = 0xFF000000 | ((b[3 * i] & 255) << 16) | ((b[3 * i + 1] & 255) << 8) | (b[3 * i + 2] & 255);
        return new int[][]{{w, h}, px};
    }

    static void writePPM(File f, int[] px, int w, int h) throws Exception {
        BufferedOutputStream o = new BufferedOutputStream(new FileOutputStream(f));
        o.write(("P6\n" + w + " " + h + "\n255\n").getBytes("US-ASCII"));
        byte[] b = new byte[w * h * 3];
        for (int i = 0; i < w * h; i++) { b[3 * i] = (byte) (px[i] >> 16); b[3 * i + 1] = (byte) (px[i] >> 8); b[3 * i + 2] = (byte) px[i]; }
        o.write(b);
        o.close();
    }

    static void writePGM(File f, byte[] g, int w, int h, int scale) throws Exception {
        BufferedOutputStream o = new BufferedOutputStream(new FileOutputStream(f));
        o.write(("P5\n" + w + " " + h + "\n255\n").getBytes("US-ASCII"));
        byte[] b = new byte[w * h];
        for (int i = 0; i < w * h; i++) b[i] = (byte) Math.min(255, (g[i] & 255) * scale);
        o.write(b);
        o.close();
    }

    public static void main(String[] a) throws Exception {
        int[][] r = readPPM(new File(a[0]));
        int w = r[0][0], h = r[0][1];
        int[] px = r[1];
        File out = new File(a[1]);
        out.mkdirs();
        boolean dewarp = a.length < 3 || !a[2].equals("nogeo");
        Retouch.removeFingers(px, w, h);
        Flatten.Prep pr = Flatten.prepare(px, w, h, true, dewarp);
        System.out.printf("prepare: hc=%.2f k=%d tmax=%d field=%s rule=%s rule2=%s%n", pr.an.hc, pr.an.k, pr.an.tmax, pr.field != null, pr.an.rule != null, pr.an.rule2 != null);
        if (pr.field != null) Flatten.remap(px, w, h, pr.field, pr.keep);
        writePPM(new File(out, "warped.ppm"), px, w, h);
        writePGM(new File(out, "keep.pgm"), pr.keep, w, h, 255);
        int n = w * h;
        Enhancer.Bg bg = Enhancer.backgroundFine(px, w, h, null);
        byte[] lq = new byte[n], cls = new byte[n];
        Flatten.normalize(px, w, h, bg, lq, cls);
        writePGM(new File(out, "lq.pgm"), lq, w, h, 1);
        int tq = Flatten.thresholds(lq, w, h)[0];
        Flatten.Analysis an = pr.field != null ? Flatten.analyze(lq, w, h, tq, true) : pr.an;
        System.out.printf("enhance: tq=%d hc=%.2f k=%d tmax=%d ruleQ=%d ruleQE=%d gain=%.2f ruleQ2=%d ruleQE2=%d gain2=%.2f hr=%d vr=%d%n", tq, an.hc, an.k, an.tmax,
                an.ruleQ, an.ruleQE, an.ruleGain, an.ruleQ2, an.ruleQE2, an.ruleGain2, an.hr.count, an.vr.count);
        if (an.rule != null) writePGM(new File(out, "rule.pgm"), an.rule, an.aw, an.ah, 255);
        if (an.rule2 != null) writePGM(new File(out, "rule2.pgm"), an.rule2, an.aw, an.ah, 255);
        byte[] strict = new byte[n], loose = new byte[n];
        for (int i = 0; i < n; i++) { strict[i] = (byte) ((lq[i] & 255) < tq ? 1 : 0); loose[i] = (byte) ((lq[i] & 255) < Flatten.LOOSE_Q ? 1 : 0); }
        writePGM(new File(out, "strict.pgm"), strict, w, h, 255);
        writePGM(new File(out, "loose.pgm"), loose, w, h, 255);
        Flatten.enhance(px, w, h, pr.keep, pr.field != null ? null : pr.an);
        writePGM(new File(out, "keep2.pgm"), pr.keep, w, h, 255);
        writePPM(new File(out, "out.ppm"), px, w, h);
    }
}
