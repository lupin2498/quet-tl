package vn.quettailieu.scanner.core;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
/** SpellDbg <vispell.txt> <từ-cần-xem> < trang (các dòng): in trạng thái + ứng viên của các từ khớp. */
public class SpellDbg {
    public static void main(String[] a) throws Exception {
        VietSpell sp = VietSpell.load(new FileInputStream(a[0]));
        PrintStream o = new PrintStream(System.out, true, "UTF-8");
        BufferedReader r = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        List<String[]> lines = new ArrayList<>();
        String ln;
        while ((ln = r.readLine()) != null) if (!ln.trim().isEmpty()) lines.add(ln.trim().split("\\s+"));
        Set<String> want = new HashSet<>(Arrays.asList(a).subList(1, a.length));
        for (String[] ws : lines) {
            VietSpell.Tok[] ts = new VietSpell.Tok[ws.length];
            for (int i = 0; i < ws.length; i++) { ts[i] = VietSpell.analyzeTok(ws[i]); VietSpell.surface(ts[i]); sp.prepare(ts[i]); }
            VietSpell.nameContext(ts);
            for (int i = 0; i < ws.length; i++) {
                VietSpell.Tok t = ts[i];
                String core = ws[i].replaceAll("[,.:;()]", "");
                if (!want.contains(core)) continue;
                o.println(ws[i] + ": kind=" + t.kind + " status=" + t.status + " sid=" + t.sid + (t.sid >= 0 ? " cost=" + sp.cost[t.sid] : "") + " case=" + t.casePat
                        + " clean=" + t.clean + " marked=" + t.marked + " cap=" + t.cap + " nameCtx=" + t.nameCtx + " rescued=" + t.rescued);
                for (int k = 0; k < t.nc; k++) {
                    String w = t.cSyl[k] < 0 ? "(giữ)" : sp.render(t, k);
                    o.println("    " + w + " cost=" + t.cCost[k] + (t.cSyl[k] >= 0 ? " freq=" + sp.cost[t.cSyl[k]] + " flag=" + t.cFlag[k] + " spec=" + VietSpell.speculative(t, k) : ""));
                }
            }
        }
    }
}
