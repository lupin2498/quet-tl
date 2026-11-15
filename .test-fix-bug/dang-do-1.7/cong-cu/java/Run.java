import vn.quettailieu.scanner.core.*;
import java.io.File;

/** Run <in.ppm> <out.ppm> <bộ lọc: số, hoặc a+b+c> : áp Enhancer.apply rồi ghi PPM. */
public class Run {
    public static void main(String[] a) throws Exception {
        int[][] r = DumpCore.readPPM(new File(a[0]));
        int w = r[0][0], h = r[0][1];
        int[] px = r[1];
        String[] t = a[2].split("\\+");
        int[] ms = new int[t.length];
        for (int i = 0; i < t.length; i++) ms[i] = Integer.parseInt(t[i]);
        int code = ms.length == 1 ? ms[0] : Enhancer.combine(ms);
        long t0 = System.nanoTime();
        Enhancer.apply(px, w, h, code, a.length < 4 || !a[3].equals("nogeo"));
        System.out.printf("%s: %s %d ms%n", a[1], Enhancer.name(code), (System.nanoTime() - t0) / 1000000);
        DumpCore.writePPM(new File(a[1]), px, w, h);
    }
}
