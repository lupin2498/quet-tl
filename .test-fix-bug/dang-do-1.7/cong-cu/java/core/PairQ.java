package vn.quettailieu.scanner.core;
import java.io.*;
import java.nio.charset.StandardCharsets;
/** PairQ <vispell.txt> a b [a b ...]: mức từ ghép + chi phí của từng âm tiết. */
public class PairQ {
    public static void main(String[] a) throws Exception {
        VietSpell sp = VietSpell.load(new FileInputStream(a[0]));
        PrintStream o = new PrintStream(System.out, true, "UTF-8");
        for (int i = 1; i + 1 < a.length; i += 2) {
            int x = id(sp, a[i]), y = id(sp, a[i + 1]);
            o.println(a[i] + "(" + x + (x >= 0 ? "," + sp.cost[x] : "") + ") " + a[i + 1] + "(" + y + (y >= 0 ? "," + sp.cost[y] : "") + ") -> mức " + sp.pairLevel(x, y));
        }
    }
    static int id(VietSpell sp, String w) {
        VietSpell.Tok t = VietSpell.analyzeTok(w);
        int n = t.post - t.pre;
        int[] ls = new int[n];
        for (int k = 0; k < n; k++) ls[k] = t.uInfo[t.pre + k] & ~VietSpell.F_UPPER;
        return sp.lookup(ls, n);
    }
}
