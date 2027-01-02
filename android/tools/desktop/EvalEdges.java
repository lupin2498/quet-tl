import vn.quettailieu.scanner.core.DocDetector;
import javax.imageio.ImageIO;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.File;
import java.io.PrintStream;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/**
 * Vùng cắt tự động (DocDetector) trên ảnh chụp tổng hợp nhiều loại nền / giấy / tư thế / ánh sáng có đáp án.
 *
 *   python3 tests/tools/make_edge_scenes.py <thư-mục> 8 && java -cp out EvalEdges <thư-mục> [<thư-mục-khác>...]
 *
 * Mỗi ảnh đo hai số: GIỮ = phần trang nhìn thấy trong ảnh còn nằm trong vùng cắt, ĐÚNG = phần vùng cắt là trang giấy.
 * Không tìm thấy mép thì vùng cắt là cả ảnh, như trong ứng dụng. Mất nội dung (GIỮ < 97%) là lỗi nặng: người dùng không
 * thấy mình mất chữ; thừa nền (ĐÚNG < 90%) thì nhìn thấy ngay và kéo lại được. Thoát mã 1 khi tỉ lệ vượt ngưỡng
 * (bản 1.7 đầu tiên: mất nội dung 14%).
 */
public class EvalEdges {
    static final double MAX_LOST = 0.03, MAX_LOST_BAD = 0.025, MAX_EXTRA = 0.12, MIN_GOOD = 0.84;
    static final int DETECT_DIM = 1024; // như Processor.DETECT_DIM

    public static void main(String[] args) throws Exception {
        final PrintStream out = new PrintStream(System.out, true, "UTF-8");
        final Map<String, int[]> groups = new TreeMap<String, int[]>();
        final List<String> bad = new ArrayList<String>();
        final int[] all = new int[5];
        ExecutorService ex = Executors.newFixedThreadPool(Math.max(1, Runtime.getRuntime().availableProcessors()));
        List<Future<Void>> jobs = new ArrayList<Future<Void>>();
        for (final String dir : args) {
            for (final String line : Files.readAllLines(new File(dir, "gt.txt").toPath())) {
                final String[] p = line.trim().split(" ");
                if (p.length < 9) continue;
                jobs.add(ex.submit(new Callable<Void>() {
                    @Override
                    public Void call() throws Exception {
                        double[][] gt = new double[4][];
                        for (int i = 0; i < 4; i++) gt[i] = new double[]{Double.parseDouble(p[1 + 2 * i]), Double.parseDouble(p[2 + 2 * i])};
                        double[] m = measure(ImageIO.read(new File(dir, p[0])), gt);
                        boolean lost = m[0] < 0.97, extra = m[1] < 0.90;
                        int[] add = {1, m[0] >= 0.98 && m[1] >= 0.95 ? 1 : 0, lost ? 1 : 0, m[0] < 0.90 ? 1 : 0, extra ? 1 : 0};
                        String tag = p[0].replaceAll("_.*", "");
                        synchronized (groups) {
                            int[] g = groups.get(tag);
                            if (g == null) groups.put(tag, g = new int[5]);
                            for (int i = 0; i < 5; i++) {
                                g[i] += add[i];
                                all[i] += add[i];
                            }
                            if (lost) bad.add(String.format(Locale.US, "  mất nội dung: %s/%s giữ %.1f%% đúng %.1f%%", new File(dir).getName(), p[0], 100 * m[0], 100 * m[1]));
                        }
                        return null;
                    }
                }));
            }
        }
        for (Future<Void> f : jobs) f.get();
        ex.shutdown();
        out.println("nhóm              ảnh   tốt  mất nội dung (nặng)  thừa nền");
        for (Map.Entry<String, int[]> e : groups.entrySet()) row(out, e.getKey(), e.getValue());
        row(out, "TỔNG", all);
        Collections.sort(bad);
        for (String s : bad) out.println(s);
        double n = Math.max(1, all[0]);
        boolean ok = all[0] > 0 && all[2] <= MAX_LOST * n && all[3] <= MAX_LOST_BAD * n && all[4] <= MAX_EXTRA * n && all[1] >= MIN_GOOD * n;
        out.println(String.format(Locale.US, "Tìm mép: %s — %d ảnh, tốt %.1f%% (>= %.0f%%), mất nội dung %.1f%% (<= %.0f%%), mất nặng %.1f%% (<= %.1f%%), thừa nền %.1f%% (<= %.0f%%)",
                ok ? "ĐẠT" : "LỖI", all[0], 100 * all[1] / n, 100 * MIN_GOOD, 100 * all[2] / n, 100 * MAX_LOST, 100 * all[3] / n, 100 * MAX_LOST_BAD,
                100 * all[4] / n, 100 * MAX_EXTRA));
        if (!ok) System.exit(1);
    }

    static void row(PrintStream out, String name, int[] g) {
        out.println(String.format(Locale.US, "%-16s %4d  %4d  %12d (%d)  %12d", name, g[0], g[1], g[2], g[3], g[4]));
    }

    /** {phần trang nhìn thấy được giữ lại, phần vùng cắt là trang}. */
    static double[] measure(BufferedImage src, double[][] gt) {
        int sw = src.getWidth(), sh = src.getHeight();
        float s = Math.min(1f, DETECT_DIM / (float) Math.max(sw, sh));
        int w = Math.round(sw * s), h = Math.round(sh * s);
        BufferedImage im = new BufferedImage(w, h, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = im.createGraphics();
        g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
        g.drawImage(src, 0, 0, w, h, null);
        g.dispose();
        DocDetector.Result r = DocDetector.detect(im.getRGB(0, 0, w, h, null, 0, w), w, h);
        double[][] frame = {{0, 0}, {sw, 0}, {sw, sh}, {0, sh}};
        double[][] crop = frame;
        if (r != null && r.quad != null) {
            crop = new double[4][];
            for (int i = 0; i < 4; i++) crop[i] = new double[]{r.quad[2 * i] * (double) sw / w, r.quad[2 * i + 1] * (double) sh / h};
            crop = clip(crop, frame);
        }
        double[][] page = clip(gt, frame);
        double both = area(clip(page, crop));
        return new double[]{both / Math.max(1, area(page)), both / Math.max(1, area(crop))};
    }

    static double signed(double[][] p) {
        double s = 0;
        for (int i = 0; i < p.length; i++) {
            double[] u = p[i], v = p[(i + 1) % p.length];
            s += u[0] * v[1] - v[0] * u[1];
        }
        return s / 2;
    }

    static double area(double[][] p) { return Math.abs(signed(p)); }

    /** Phần của đa giác p nằm trong đa giác LỒI q (Sutherland–Hodgman). */
    static double[][] clip(double[][] p, double[][] q) {
        double turn = signed(q) >= 0 ? 1 : -1;
        for (int i = 0; i < q.length && p.length > 0; i++) {
            double[] a = q[i], b = q[(i + 1) % q.length];
            double nx = -(b[1] - a[1]) * turn, ny = (b[0] - a[0]) * turn, c = -(nx * a[0] + ny * a[1]);
            List<double[]> keep = new ArrayList<double[]>();
            for (int k = 0; k < p.length; k++) {
                double[] u = p[k], v = p[(k + 1) % p.length];
                double du = nx * u[0] + ny * u[1] + c, dv = nx * v[0] + ny * v[1] + c;
                if (du >= 0) keep.add(u);
                if ((du > 0 && dv < 0) || (du < 0 && dv > 0)) {
                    double t = du / (du - dv);
                    keep.add(new double[]{u[0] + t * (v[0] - u[0]), u[1] + t * (v[1] - u[1])});
                }
            }
            p = keep.toArray(new double[0][]);
        }
        return p;
    }
}
