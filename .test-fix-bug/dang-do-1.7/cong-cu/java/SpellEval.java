import vn.quettailieu.scanner.core.VietSpell;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;

/**
 * SpellEval <vispell.txt> <file...>: file .tsv = một trang kết quả ML Kit (x0 y0 x1 y1 dòng chữ độ-tin-cậy); file khác = các
 * trang ngăn bằng "=====", mỗi dòng là các từ ngăn bằng dấu cách / tab. In từng từ bị đổi: "file:dòng  trước -> sau | ngữ cảnh".
 * -Dquiet=true chỉ in tổng số.
 */
public class SpellEval {
    public static void main(String[] a) throws Exception {
        VietSpell sp = VietSpell.load(new FileInputStream(a[0]));
        PrintStream o = new PrintStream(System.out, true, "UTF-8");
        boolean quiet = Boolean.getBoolean("quiet");
        int total = 0, changed = 0;
        for (int fi = 1; fi < a.length; fi++) {
            List<String> raw = Files.readAllLines(Paths.get(a[fi]), StandardCharsets.UTF_8);
            List<List<String[]>> pages = new ArrayList<>();
            String name = new File(a[fi]).getName();
            if (a[fi].endsWith(".tsv") && raw.size() > 0 && raw.get(0).split("\t", -1).length >= 6 && isNum(raw.get(0).split("\t", -1)[0])) {
                LinkedHashMap<String, List<String>> lines = new LinkedHashMap<>();
                for (String ln : raw) {
                    String[] p = ln.split("\t", -1);
                    if (p.length < 6) continue;
                    lines.computeIfAbsent(p[4], k -> new ArrayList<>()).add(p[5]);
                }
                List<String[]> pg = new ArrayList<>();
                for (List<String> l : lines.values()) pg.add(l.toArray(new String[0]));
                pages.add(pg);
            } else {
                List<String[]> cur = new ArrayList<>();
                for (String ln : raw) {
                    if (ln.equals("=====")) { pages.add(cur); cur = new ArrayList<>(); continue; }
                    if (ln.trim().isEmpty() || ln.startsWith("##")) continue;
                    cur.add(ln.trim().split("[ \t]+"));
                }
                if (!cur.isEmpty()) pages.add(cur);
            }
            int pi = 0;
            for (List<String[]> pg : pages) {
                String[][] in = pg.toArray(new String[0][]);
                String[][] out = sp.correctLines(in);
                for (int l = 0; l < in.length; l++) {
                    for (int k = 0; k < in[l].length; k++) {
                        total++;
                        if (!in[l][k].equals(out[l][k])) {
                            changed++;
                            if (!quiet) o.println(name + ":p" + pi + ":" + (l + 1) + "\t" + in[l][k] + " -> " + out[l][k] + "\t| " + String.join(" ", in[l]));
                        }
                    }
                }
                pi++;
            }
        }
        o.println("TỔNG: " + total + " từ, " + changed + " từ đổi");
    }
    static boolean isNum(String s) { try { Double.parseDouble(s); return true; } catch (Exception e) { return false; } }
}
