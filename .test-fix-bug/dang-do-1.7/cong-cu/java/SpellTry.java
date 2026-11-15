import vn.quettailieu.scanner.core.VietSpell;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

/** SpellTry <vispell.txt> : đọc các dòng từ stdin, in dòng đã sửa (đánh dấu dòng thay đổi). */
public class SpellTry {
    public static void main(String[] a) throws Exception {
        VietSpell sp = VietSpell.load(new FileInputStream(a[0]));
        BufferedReader r = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        List<String[]> lines = new ArrayList<>();
        String ln;
        while ((ln = r.readLine()) != null) lines.add(ln.trim().split("\\s+"));
        String[][] in = lines.toArray(new String[0][]);
        String[][] out = sp.correctLines(in);
        PrintStream o = new PrintStream(System.out, true, "UTF-8");
        for (int i = 0; i < in.length; i++) {
            String x = String.join(" ", in[i]), y = String.join(" ", out[i]);
            o.println((x.equals(y) ? "  " : "* ") + x + (x.equals(y) ? "" : "\n    -> " + y));
        }
    }
}
