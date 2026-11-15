import vn.quettailieu.scanner.core.VietSpell;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
/** SpellAcc <vispell.txt> <cases.tsv> <truth.tsv>: độ chính xác trước / sau khi sửa so với đáp án (so sau khi chuẩn hoá NFC). */
public class SpellAcc {
    public static void main(String[] a) throws Exception {
        VietSpell sp = VietSpell.load(new FileInputStream(a[0]));
        List<String> c = rd(a[1]), t = rd(a[2]);
        PrintStream o = new PrintStream(System.out, true, "UTF-8");
        boolean show = Boolean.getBoolean("show");
        int n = 0, wrongBefore = 0, wrongAfter = 0, fixed = 0, broken = 0, changedWrong = 0;
        List<String[]> pg = new ArrayList<>(), tg = new ArrayList<>();
        for (int i = 0; i <= c.size(); i++) {
            boolean end = i == c.size() || c.get(i).equals("=====");
            if (!end) { pg.add(c.get(i).split("\t", -1)); tg.add(t.get(i).split("\t", -1)); continue; }
            String[][] in = pg.toArray(new String[0][]);
            String[][] out = sp.correctLines(in);
            for (int l = 0; l < in.length; l++) for (int k = 0; k < in[l].length; k++) {
                String tr = nfc(tg.get(l)[k]), b = nfc(in[l][k]), af = nfc(out[l][k]);
                if (tr.equals("<SKIP>")) continue;
                n++;
                boolean wb = !b.equals(tr), wa = !af.equals(tr);
                if (wb) wrongBefore++;
                if (wa) wrongAfter++;
                if (wb && !wa) fixed++;
                if (!wb && wa) { broken++; if (show) o.println("HỎNG\t" + in[l][k] + " -> " + out[l][k] + "\t| " + String.join(" ", in[l])); }
                if (wb && wa && !b.equals(af)) { changedWrong++; if (show) o.println("SAI\t" + in[l][k] + " -> " + out[l][k] + " (đúng: " + tg.get(l)[k] + ")\t| " + String.join(" ", in[l])); }
                if (wb && wa && b.equals(af) && show && Boolean.getBoolean("showmiss")) o.println("SÓT\t" + in[l][k] + " (đúng: " + tg.get(l)[k] + ")");
            }
            pg.clear(); tg.clear();
        }
        o.println("từ " + n + " | sai trước " + wrongBefore + " | sai sau " + wrongAfter + " | sửa đúng " + fixed + " | làm hỏng từ đúng " + broken + " | sửa sai thành sai khác " + changedWrong);
    }
    static List<String> rd(String p) throws IOException {
        String[] x = new String(Files.readAllBytes(Paths.get(p)), StandardCharsets.UTF_8).split("\n", -1);
        List<String> l = new ArrayList<>(Arrays.asList(x));
        if (!l.isEmpty() && l.get(l.size() - 1).isEmpty()) l.remove(l.size() - 1);
        return l;
    }
    static String nfc(String s) { return java.text.Normalizer.normalize(s, java.text.Normalizer.Form.NFC); }
}
