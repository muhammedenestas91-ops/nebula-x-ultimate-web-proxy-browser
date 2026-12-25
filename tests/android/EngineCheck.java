import app.nebulax.navigator.adblock.FilterEngine;
import app.nebulax.navigator.adblock.PublicSuffix;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * Checks the Android filter engine (Java) against the website's engine (TypeScript): every answer in the corpus made
 * by tests/android/corpus.mts must come out the same. Exit code 1 on any difference.
 *
 *   javac -d out android/browser/src/main/java/app/nebulax/navigator/adblock/*.java tests/android/EngineCheck.java
 *   java -cp out EngineCheck <lists dir> <public_suffix_list.dat> <corpus.jsonl>
 */
public class EngineCheck {
    public static void main(String[] a) throws Exception {
        String dir = a[0];
        PublicSuffix psl = new PublicSuffix(read(a[1]));
        long t0 = System.nanoTime();
        FilterEngine e = new FilterEngine(psl);
        e.add(read(dir + "/2.txt"));
        e.add(read(dir + "/13.txt"));
        e.addHosts(read(dir + "/15.txt"));
        long t1 = System.nanoTime();
        int n = 0, diff = 0, hostDiff = 0, domainDiff = 0, pageDiff = 0, cssDiff = 0, scriptPages = 0;
        long matchNs = 0;
        for (String line : Files.readAllLines(Paths.get(a[2]), StandardCharsets.UTF_8)) {
            if (line.isEmpty()) continue;
            Map<String, Object> o = obj(new Json(line).value());
            String k = (String) o.get("k");
            if (k.equals("m")) {
                n++;
                long s = System.nanoTime();
                FilterEngine.Result r = e.match((String) o.get("u"), (String) o.get("t"), (String) o.get("p"));
                matchNs += System.nanoTime() - s;
                if (r.blocked != (Boolean) o.get("b") || r.redirect != (Boolean) o.get("r")) { if (++diff <= 10) System.out.println("MATCH DIFF " + line + " java=" + r.blocked + "/" + r.redirect); }
            } else if (k.equals("h")) {
                String h = (String) o.get("h");
                if (e.blocksHost(h) != (Boolean) o.get("b")) { if (++hostDiff <= 5) System.out.println("HOST DIFF " + line); }
                String d = psl.getDomain(h);
                if (!Objects.equals(d, o.get("d"))) { if (++domainDiff <= 10) System.out.println("DOMAIN DIFF " + h + " ts=" + o.get("d") + " java=" + d); }
            } else if (k.equals("p")) {
                String h = (String) o.get("h");
                List<Object> ex = arr(o.get("ex"));
                String[] kinds = { "urlblock", "elemhide", "generichide", "jsinject" };
                for (int i = 0; i < 4; i++) if (e.pageException(h, kinds[i]) != (Boolean) ex.get(i)) { if (++pageDiff <= 5) System.out.println("PAGE DIFF " + h + " " + kinds[i]); }
                FilterEngine.SiteCss sc = e.siteCss(h);
                if (!sc.css.equals(o.get("css")) || !sc.unhide.equals(arr(o.get("unhide")))) { if (++cssDiff <= 5) System.out.println("SITECSS DIFF " + h); }
                List<String> js = e.siteScriptlets(h);
                if (!js.equals(arr(o.get("js")))) { if (++cssDiff <= 5) System.out.println("SCRIPTLET DIFF " + h + " ts=" + o.get("js") + " java=" + js); }
                else if (!js.isEmpty()) scriptPages++;
            } else if (k.equals("g")) {
                if (!e.genericCss().equals(o.get("css"))) { cssDiff++; System.out.println("GENERIC CSS DIFF"); }
                Map<String, Object> st = obj(o.get("stats"));
                System.out.println("stats ts=" + st + " java={networkRules=" + e.networkRules() + ", cosmeticRules=" + e.cosmeticRules + ", scriptletRules=" + e.scriptletRules + ", genericSelectors=" + e.genericSelectors() + "}");
                if (((Number) st.get("networkRules")).intValue() != e.networkRules() || ((Number) st.get("cosmeticRules")).intValue() != e.cosmeticRules
                    || ((Number) st.get("scriptletRules")).intValue() != e.scriptletRules) cssDiff++;
            }
        }
        System.out.println(scriptPages + " page hosts with scriptlets (same on both)");
        System.out.printf("load %.0f ms; %d requests, %.1f µs per check; diffs: match=%d host=%d domain=%d page=%d css=%d%n",
            (t1 - t0) / 1e6, n, matchNs / 1e3 / Math.max(1, n), diff, hostDiff, domainDiff, pageDiff, cssDiff);
        if (diff + hostDiff + domainDiff + pageDiff + cssDiff > 0) System.exit(1);
    }

    static String read(String p) throws Exception { return new String(Files.readAllBytes(Paths.get(p)), StandardCharsets.UTF_8); }
    @SuppressWarnings("unchecked") static Map<String, Object> obj(Object o) { return (Map<String, Object>) o; }
    @SuppressWarnings("unchecked") static List<Object> arr(Object o) { return (List<Object>) o; }

    /** Minimal JSON reader for the corpus (objects, arrays, strings, numbers, booleans, null). */
    static final class Json {
        final String s; int i = 0;
        Json(String s) { this.s = s; }
        void ws() { while (i < s.length() && s.charAt(i) <= ' ') i++; }
        Object value() {
            ws();
            char c = s.charAt(i);
            if (c == '{') { i++; Map<String, Object> m = new LinkedHashMap<>(); ws(); if (s.charAt(i) == '}') { i++; return m; }
                while (true) { ws(); String key = str(); ws(); i++; m.put(key, value()); ws(); if (s.charAt(i++) == '}') return m; } }
            if (c == '[') { i++; List<Object> l = new ArrayList<>(); ws(); if (s.charAt(i) == ']') { i++; return l; }
                while (true) { l.add(value()); ws(); if (s.charAt(i++) == ']') return l; } }
            if (c == '"') return str();
            if (s.startsWith("true", i)) { i += 4; return Boolean.TRUE; }
            if (s.startsWith("false", i)) { i += 5; return Boolean.FALSE; }
            if (s.startsWith("null", i)) { i += 4; return null; }
            int st = i; while (i < s.length() && "+-0123456789.eE".indexOf(s.charAt(i)) >= 0) i++;
            return Double.parseDouble(s.substring(st, i));
        }
        String str() {
            StringBuilder b = new StringBuilder(); i++;
            while (true) {
                char c = s.charAt(i++);
                if (c == '"') return b.toString();
                if (c != '\\') { b.append(c); continue; }
                char x = s.charAt(i++);
                switch (x) {
                    case 'n': b.append('\n'); break; case 't': b.append('\t'); break; case 'r': b.append('\r'); break;
                    case 'b': b.append('\b'); break; case 'f': b.append('\f'); break;
                    case 'u': b.append((char) Integer.parseInt(s.substring(i, i + 4), 16)); i += 4; break;
                    default: b.append(x);
                }
            }
        }
    }
}
