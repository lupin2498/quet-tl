package vn.quettailieu.scanner.core;

/** Cầu nối gỡ rối: chạy từng bước của Flatten.apply và giữ lại các mảng trung gian. */
public class DirtBridge {
    public int w, h, d;
    public float hc;
    public int[] warped, out;
    public byte[] keep0, keep2, lq, dirt;
    public Flatten.Field field;

    public static DirtBridge run(int[] src, int w, int h) {
        DirtBridge b = new DirtBridge();
        b.w = w;
        b.h = h;
        int[] px = src.clone();
        Retouch.removeFingers(px, w, h);
        Flatten.Prep pr = Flatten.prepare(px, w, h, true, true);
        b.field = pr.field;
        if (pr.field != null) Flatten.remap(px, w, h, pr.field, pr.keep);
        b.warped = px.clone();
        b.keep0 = pr.keep.clone();
        int n = w * h;
        Enhancer.Bg bg = Enhancer.backgroundFine(px, w, h, null);
        byte[] lq = new byte[n], cls = new byte[n];
        Flatten.normalize(px, w, h, bg, lq, cls);
        int tq = Flatten.thresholds(lq, w, h)[0];
        Flatten.Analysis an = pr.field != null ? Flatten.analyze(lq, w, h, tq, true) : pr.an;
        b.hc = an.hc > 0f ? an.hc * an.k : Math.max(w, h) / 90f;
        b.d = Flatten.cleanBlock(w, h);
        b.lq = lq;
        Flatten.enhance(px, w, h, pr.keep, pr.field != null ? null : pr.an);
        b.keep2 = pr.keep;
        b.out = px;
        b.dirt = Flatten.dirtBlocks(lq, pr.keep, w, h, b.d, b.hc);
        return b;
    }
}
