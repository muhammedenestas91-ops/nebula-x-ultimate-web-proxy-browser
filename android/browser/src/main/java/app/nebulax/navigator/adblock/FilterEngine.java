package app.nebulax.navigator.adblock;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Content blocker for AdGuard / Adblock Plus filter lists: a line-for-line port of the website's engine
 * (server/src/adblock/engine.ts), so both platforms block the same requests. tests/android/EngineCheck.java compares
 * the two on the real lists.
 *
 * Supported: network rules (||host^, plain and wildcard patterns, | anchors, ^ separators), exceptions (@@), the options
 * third-party / ~third-party, domain=, important, the resource types, redirect, and the page-level exceptions $document /
 * $urlblock / $elemhide / $generichide / $jsinject. Element hiding: ##selector, site##selector and #@# exceptions.
 * Scriptlets: site#%#//scriptlet('name', …) for the names in SCRIPTLET_NAMES (run by native/scriptlets.js, NEBULA X's own
 * code; raw JavaScript rules never) and their #@%# exceptions. Regular-expression rules, generic scriptlets, extended CSS
 * and options that rewrite requests are skipped rather than guessed at.
 */
public final class FilterEngine {
    private static final Set<String> TYPES = new HashSet<>(Arrays.asList("subdocument", "script", "stylesheet", "image", "media", "font", "xmlhttprequest", "websocket", "ping", "object", "other"));
    private static final Map<String, String> TYPE_ALIAS = new HashMap<>();
    static {
        TYPE_ALIAS.put("css", "stylesheet");
        TYPE_ALIAS.put("xhr", "xmlhttprequest");
        TYPE_ALIAS.put("frame", "subdocument");
        TYPE_ALIAS.put("object-subrequest", "object");
    }
    /** Scriptlets the app implements (native/scriptlets.js; the same list as the TS engine's SCRIPTLET_NAMES). */
    public static final Set<String> SCRIPTLET_NAMES = new HashSet<>(Arrays.asList(
        "set-constant", "json-prune", "json-prune-fetch-response", "json-prune-xhr-response", "abort-on-property-read",
        "abort-on-property-write", "abort-current-inline-script", "prevent-fetch", "prevent-xhr", "prevent-window-open",
        "prevent-setTimeout", "prevent-setInterval", "adjust-setTimeout", "adjust-setInterval", "remove-attr", "remove-class",
        "set-cookie", "set-local-storage-item", "set-session-storage-item"));
    private static final Set<String> IGNORED_OPTS = new HashSet<>(Arrays.asList("match-case"));
    /** JavaScript's \s (the TS engine's regular expressions use it). */
    private static final String JS_SPACE = "\\t\\n\\x0B\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff";
    private static final Pattern COSMETIC = Pattern.compile("^([^#" + JS_SPACE + "]*?)(##|#@#|#\\?#|#\\$#|#%#|#@\\?#|#@\\$#|#@%#|\\$\\$|\\$@\\$)(.+)$");
    private static final Pattern UNSUPPORTED_SELECTOR = Pattern.compile(":(?:has-text|-abp-|contains|matches-css|xpath|upward|remove|style|min-text-length|matches-attr|matches-property|nth-ancestor|watch-attr|if|if-not)\\b|^\\+js|\\{");
    private static final Pattern OPTS = Pattern.compile("^[~\\w-]+(?:=|,|$)");
    private static final Pattern PURE = Pattern.compile("^\\|\\|([a-z0-9.-]+)\\^?$");
    private static final Pattern HOST_RULE = Pattern.compile("^\\|\\|([a-z0-9.-]+)(.*)$");
    private static final Pattern DNS_LINE = Pattern.compile("^(@@)?\\|\\|([a-z0-9.-]+\\.[a-z0-9-]+)\\^(\\$important)?[" + JS_SPACE + "]*$");

    private final PublicSuffix psl;

    public FilterEngine(PublicSuffix psl) { this.psl = psl; }

    // ------------------------------------------------------------------ patterns
    private static final char CARET = '^';

    private static boolean isWordish(char c) {
        return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '.' || c == '%' || c == '-';
    }

    private static int matchSegment(String seg, String s, int p) {
        int i = p;
        for (int k = 0; k < seg.length(); k++) {
            char a = seg.charAt(k);
            if (i >= s.length()) {
                if (a != CARET) return -1;
                continue;
            }
            char c = s.charAt(i);
            if (a == CARET) { if (isWordish(c)) return -1; }
            else if (c != a) return -1;
            i++;
        }
        return i;
    }

    private static int findSegment(String seg, String s, int from) {
        if (seg.indexOf('^') < 0) { int i = s.indexOf(seg, from); return i < 0 ? -1 : i + seg.length(); }
        for (int q = from; q <= s.length(); q++) { int e = matchSegment(seg, s, q); if (e >= 0) return e; }
        return -1;
    }

    /** A compiled pattern: its *-free parts and anchors (linear time: no backtracking regular expressions). */
    static final class Glob {
        final String[] segs; final boolean startAnchor, endAnchor, domainAnchor;
        Glob(String[] segs, boolean startAnchor, boolean endAnchor, boolean domainAnchor) { this.segs = segs; this.startAnchor = startAnchor; this.endAnchor = endAnchor; this.domainAnchor = domainAnchor; }

        private boolean from(String s, int at, boolean anchored) {
            int last = segs.length - 1;
            int cur = at;
            for (int n = 0; n <= last; n++) {
                String seg = segs[n];
                boolean mustStartHere = n == 0 && anchored;
                if (n == last && endAnchor) {
                    if (mustStartHere) return matchSegment(seg, s, cur) == s.length();
                    for (int q = cur; q <= s.length(); q++) if (matchSegment(seg, s, q) == s.length()) return true;
                    return false;
                }
                int e = mustStartHere ? matchSegment(seg, s, cur) : findSegment(seg, s, cur);
                if (e < 0) return false;
                cur = e;
            }
            return true;
        }

        boolean test(String s) {
            if (!domainAnchor) return from(s, 0, startAnchor);
            int sep = s.indexOf("://");
            if (sep <= 0) return false;
            for (int i = 0; i < sep; i++) { char c = s.charAt(i); if (!((c >= 'a' && c <= 'z') || c == '-')) return false; }
            int hostStart = sep + 3;
            if (from(s, hostStart, true)) return true;
            for (int i = hostStart; i < s.length(); i++) {
                char c = s.charAt(i);
                if (c == '/' || c == '?' || c == '#') break;
                if (c == '.' && from(s, i + 1, true)) return true;
            }
            return false;
        }
    }

    static Glob compilePattern(String pattern, boolean domainAnchor) {
        String p = pattern;
        boolean startAnchor = p.startsWith("|");
        if (startAnchor) p = p.substring(1);
        boolean endAnchor = p.endsWith("|") && p.length() > 0;
        if (endAnchor) p = p.substring(0, p.length() - 1);
        return new Glob(p.split("\\*", -1), startAnchor, endAnchor, domainAnchor);
    }

    private static boolean tokenChar(char c) { return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '%'; }

    /** A token for indexing: a run of [a-z0-9%] that the URL must contain as a whole token. */
    static String bestToken(String p) {
        String best = null;
        int i = 0;
        while (i < p.length()) {
            if (!tokenChar(p.charAt(i))) { i++; continue; }
            int j = i;
            while (j < p.length() && tokenChar(p.charAt(j))) j++;
            if (j - i >= 3) {
                boolean skip = (i > 0 && p.charAt(i - 1) == '*') || (j < p.length() && p.charAt(j) == '*') || (i == 0 && !p.startsWith("|"));
                if (!skip && (best == null || j - i > best.length())) best = p.substring(i, j);
            }
            i = j;
        }
        return best;
    }

    private static boolean hostMatches(String host, List<String> list) {
        for (String d : list) {
            if (d.endsWith(".*")) {
                String base = d.substring(0, d.length() - 2);
                int i = host.indexOf(base + ".");
                if (i == 0 || (i > 0 && host.charAt(i - 1) == '.')) return true;
            } else if (host.equals(d) || host.endsWith("." + d)) return true;
        }
        return false;
    }

    public boolean isThirdParty(String reqHost, String pageHost) {
        if (pageHost == null || pageHost.isEmpty()) return false;
        String a = psl.getDomain(reqHost);
        String b = psl.getDomain(pageHost);
        return !(a != null ? a : reqHost).equals(b != null ? b : pageHost);
    }

    static List<String> hostSuffixes(String host) {
        List<String> out = new ArrayList<>();
        out.add(host);
        int i = host.indexOf('.');
        while (i >= 0) { out.add(host.substring(i + 1)); i = host.indexOf('.', i + 1); }
        return out;
    }

    private static boolean jsSpace(char c) {
        return c == '\t' || c == '\n' || c == 0x0B || c == '\f' || c == '\r' || c == ' ' || c == 0xA0 || c == 0x1680 || (c >= 0x2000 && c <= 0x200A)
            || c == 0x2028 || c == 0x2029 || c == 0x202F || c == 0x205F || c == 0x3000 || c == 0xFEFF;
    }

    /** JavaScript's String.prototype.trim. */
    static String jsTrim(String s) {
        int a = 0, b = s.length();
        while (a < b && jsSpace(s.charAt(a))) a++;
        while (b > a && jsSpace(s.charAt(b - 1))) b--;
        return a == 0 && b == s.length() ? s : s.substring(a, b);
    }

    private interface LineFn { void line(String l); }

    private static void eachLine(String text, LineFn fn) {
        int i = 0;
        while (i < text.length()) {
            int j = text.indexOf('\n', i);
            if (j < 0) j = text.length();
            fn.line(text.substring(i, j));
            i = j + 1;
        }
    }

    /** Host names packed into one sorted string, looked up by binary search (little memory for 200 000 hosts). */
    static final class HostSet {
        private final ArrayList<String> pending = new ArrayList<>();
        private String packed = "";
        private int[] offs = new int[1];
        /** Lookups run on many WebView threads at once: the set is sorted once, before any of them sees it. */
        private volatile boolean sealed = true;

        void add(String h) { pending.add(h); sealed = false; }
        int size() { seal(); return offs.length - 1; }

        synchronized void seal() {
            if (sealed) return;
            sealed = true;
            if (pending.isEmpty()) return;
            ArrayList<String> all = new ArrayList<>(pending);
            for (int i = 0; i + 1 < offs.length; i++) all.add(packed.substring(offs[i], offs[i + 1]));
            java.util.Collections.sort(all);
            ArrayList<String> uniq = new ArrayList<>(all.size());
            for (String h : all) if (uniq.isEmpty() || !h.equals(uniq.get(uniq.size() - 1))) uniq.add(h);
            int[] o = new int[uniq.size() + 1];
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < uniq.size(); i++) { o[i] = sb.length(); sb.append(uniq.get(i)); }
            o[uniq.size()] = sb.length();
            packed = sb.toString();
            offs = o;
            pending.clear();
        }

        boolean has(String host) {
            if (!sealed) seal();
            int lo = 0, hi = offs.length - 2;
            while (lo <= hi) {
                int mid = (lo + hi) >>> 1;
                int c = compare(host, mid);
                if (c == 0) return true;
                if (c < 0) hi = mid - 1; else lo = mid + 1;
            }
            return false;
        }

        private int compare(String host, int i) {
            int start = offs[i], len = offs[i + 1] - start;
            int m = Math.min(host.length(), len);
            for (int k = 0; k < m; k++) {
                int d = host.charAt(k) - packed.charAt(start + k);
                if (d != 0) return d;
            }
            return host.length() - len;
        }
    }

    // ------------------------------------------------------------------ rules
    static final class NetRule {
        Glob re; String host; boolean exception, important; Boolean thirdParty;
        Set<String> types, notTypes; List<String> domains, notDomains; boolean redirect;
        boolean page, pageDocument, pageUrlblock, pageElemhide, pageGenerichide, pageJsinject;
    }

    public static final class Result {
        public final boolean blocked, redirect;
        Result(boolean blocked, boolean redirect) { this.blocked = blocked; this.redirect = redirect; }
        static final Result NONE = new Result(false, false);
    }

    private final Map<String, List<NetRule>> byHost = new HashMap<>();
    private final Map<String, List<NetRule>> byToken = new HashMap<>();
    private final List<NetRule> generic = new ArrayList<>();
    private final HostSet dnsHosts = new HostSet(), dnsExcept = new HostSet(), pureHosts = new HostSet(), pureExcept = new HostSet();
    private int netCount = 0;
    private final LinkedHashSet<String> genericHide = new LinkedHashSet<>(), genericHideExcept = new LinkedHashSet<>();
    private final Map<String, LinkedHashSet<String>> siteHide = new HashMap<>(), siteHideExcept = new HashMap<>();
    public int cosmeticRules = 0;
    private final Map<String, LinkedHashSet<String>> scripts = new HashMap<>(), scriptExcept = new HashMap<>();
    private final Set<String> scriptExceptGeneric = new HashSet<>();
    private final Map<String, String> scriptName = new HashMap<>();
    public int scriptletRules = 0;
    private volatile String genericCssCache = null;

    /**
     * Finishes building: sorts the host sets and prepares the generic stylesheet. Call it before the engine is used
     * from more than one thread (the WebView checks requests on several threads at once).
     */
    public synchronized void seal() {
        dnsHosts.seal(); dnsExcept.seal(); pureHosts.seal(); pureExcept.seal();
        genericCss();
    }

    /** A DNS-style list (AdGuard DNS filter): only plain ||host^ rules and their @@ exceptions are used. */
    public void addHosts(String text) {
        eachLine(text, (raw) -> {
            Matcher m = DNS_LINE.matcher(jsTrim(raw).toLowerCase(Locale.ROOT));
            if (m.find()) (m.group(1) != null ? dnsExcept : dnsHosts).add(m.group(2));
        });
        dnsHosts.seal();
        dnsExcept.seal();
    }

    public int networkRules() { return netCount + dnsHosts.size(); }

    public void add(String text) {
        eachLine(text, (raw) -> {
            String line = jsTrim(raw);
            if (line.isEmpty() || line.startsWith("!") || line.startsWith("[")) return;
            if (addCosmetic(line)) return;
            if (line.startsWith("#")) return;
            addNetwork(line);
        });
        pureHosts.seal();
        pureExcept.seal();
        genericCssCache = null;
    }

    private boolean addCosmetic(String line) {
        Matcher m = COSMETIC.matcher(line);
        if (!m.find()) return false;
        String domainsPart = m.group(1), sep = m.group(2), body = m.group(3);
        if (sep.equals("#%#") || sep.equals("#@%#")) { addScriptlet(domainsPart, sep.equals("#@%#"), jsTrim(body)); return true; }
        if (!sep.equals("##") && !sep.equals("#@#")) return true;
        String sel = jsTrim(body);
        if (sel.isEmpty() || UNSUPPORTED_SELECTOR.matcher(sel).find()) return true;
        boolean except = sep.equals("#@#");
        List<String> domains = new ArrayList<>();
        if (!domainsPart.isEmpty()) for (String d : domainsPart.split(",", -1)) { String t = jsTrim(d).toLowerCase(Locale.ROOT); if (!t.isEmpty()) domains.add(t); }
        List<String> positive = new ArrayList<>();
        for (String d : domains) if (!d.startsWith("~")) positive.add(d);
        if (domains.isEmpty()) {
            (except ? genericHideExcept : genericHide).add(sel);
        } else if (!positive.isEmpty()) {
            Map<String, LinkedHashSet<String>> map = except ? siteHideExcept : siteHide;
            for (String d : positive) {
                LinkedHashSet<String> s = map.get(d);
                if (s == null) map.put(d, s = new LinkedHashSet<>());
                s.add(sel);
            }
        } else return true;
        cosmeticRules++;
        return true;
    }

    private static void addTo(Map<String, LinkedHashSet<String>> map, String key, String value) {
        LinkedHashSet<String> s = map.get(key);
        if (s == null) map.put(key, s = new LinkedHashSet<>());
        s.add(value);
    }

    private void addScriptlet(String domainsPart, boolean except, String body) {
        List<String> args = parseScriptlet(body);
        if (args == null) return;
        List<String> positive = new ArrayList<>(), negative = new ArrayList<>();
        if (!domainsPart.isEmpty()) for (String d : domainsPart.split(",", -1)) {
            String t = jsTrim(d).toLowerCase(Locale.ROOT);
            if (t.isEmpty()) continue;
            if (!t.startsWith("~")) positive.add(t);
            else if (t.length() > 1) negative.add(t.substring(1));
        }
        if (except) {
            String key = args.isEmpty() ? "*" : args.size() == 1 ? "n:" + args.get(0) : jsonArray(args);
            if (positive.isEmpty()) { if (negative.isEmpty()) scriptExceptGeneric.add(key); return; }
            for (String d : positive) addTo(scriptExcept, d, key);
            return;
        }
        if (args.isEmpty() || !SCRIPTLET_NAMES.contains(args.get(0)) || positive.isEmpty()) return;
        String key = jsonArray(args);
        scriptName.put(key, args.get(0));
        for (String d : positive) addTo(scripts, d, key);
        for (String d : negative) addTo(scriptExcept, d, key);
        scriptletRules++;
    }

    /** `//scriptlet('name', 'arg', …)` → its arguments (a backslash escapes only the quote character); null if malformed. */
    public static List<String> parseScriptlet(String body) {
        String head = "//scriptlet(";
        if (!body.startsWith(head) || !body.endsWith(")")) return null;
        String inner = body.substring(head.length(), body.length() - 1);
        List<String> args = new ArrayList<>();
        int i = 0, n = inner.length();
        for (;;) {
            while (i < n && (inner.charAt(i) == ' ' || inner.charAt(i) == '\t')) i++;
            if (i >= n) break;
            char q = inner.charAt(i);
            if (q != '\'' && q != '"') return null;
            i++;
            StringBuilder arg = new StringBuilder();
            boolean closed = false;
            while (i < n) {
                char c = inner.charAt(i);
                if (c == '\\' && i + 1 < n && inner.charAt(i + 1) == q) { arg.append(q); i += 2; continue; }
                if (c == q) { closed = true; i++; break; }
                arg.append(c);
                i++;
            }
            if (!closed) return null;
            args.add(arg.toString());
            while (i < n && (inner.charAt(i) == ' ' || inner.charAt(i) == '\t')) i++;
            if (i >= n) break;
            if (inner.charAt(i) != ',') return null;
            i++;
        }
        return args;
    }

    /** JSON.stringify of a list of strings, character for character as JavaScript writes it. */
    public static String jsonArray(List<String> list) {
        StringBuilder sb = new StringBuilder("[");
        for (int k = 0; k < list.size(); k++) {
            if (k > 0) sb.append(',');
            String v = list.get(k);
            sb.append('"');
            for (int j = 0; j < v.length(); j++) {
                char c = v.charAt(j);
                switch (c) {
                    case '"': sb.append("\\\""); break;
                    case '\\': sb.append("\\\\"); break;
                    case '\b': sb.append("\\b"); break;
                    case '\f': sb.append("\\f"); break;
                    case '\n': sb.append("\\n"); break;
                    case '\r': sb.append("\\r"); break;
                    case '\t': sb.append("\\t"); break;
                    default:
                        boolean lone = Character.isSurrogate(c) && !(Character.isHighSurrogate(c) && j + 1 < v.length() && Character.isLowSurrogate(v.charAt(j + 1)))
                            && !(Character.isLowSurrogate(c) && j > 0 && Character.isHighSurrogate(v.charAt(j - 1)));
                        if (c < 0x20 || lone) sb.append(String.format(Locale.ROOT, "\\u%04x", (int) c));
                        else sb.append(c);
                }
            }
            sb.append('"');
        }
        return sb.append(']').toString();
    }

    private void addNetwork(String line) {
        boolean exception = false;
        String p = line;
        if (p.startsWith("@@")) { exception = true; p = p.substring(2); }
        String opts = "";
        int dollar = p.lastIndexOf('$');
        if (dollar >= 0 && OPTS.matcher(p.substring(dollar + 1)).find()) { opts = p.substring(dollar + 1); p = p.substring(0, dollar); }
        if (p.startsWith("/") && p.endsWith("/") && p.length() > 2) return;
        if (p.isEmpty() || p.equals("*") || p.equals("|") || p.equals("||")) { if (opts.isEmpty()) return; p = "*"; }
        NetRule rule = new NetRule();
        rule.exception = exception;
        if (!opts.isEmpty()) {
            for (String o : opts.split(",", -1)) {
                String[] parts = o.split("=", -1); // JavaScript's split("=", 2): the first two pieces
                String nameRaw = parts[0];
                String value = parts.length > 1 ? parts[1] : null;
                boolean neg = nameRaw.startsWith("~");
                String name = (neg ? nameRaw.substring(1) : nameRaw).toLowerCase(Locale.ROOT);
                String type = TYPE_ALIAS.containsKey(name) ? TYPE_ALIAS.get(name) : name;
                if (name.equals("third-party") || name.equals("3p")) rule.thirdParty = !neg;
                else if (name.equals("first-party") || name.equals("1p")) rule.thirdParty = neg;
                else if (name.equals("important")) rule.important = true;
                else if (name.equals("domain") && value != null && !value.isEmpty()) {
                    for (String d : value.toLowerCase(Locale.ROOT).split("\\|", -1)) {
                        if (d.startsWith("~")) { if (rule.notDomains == null) rule.notDomains = new ArrayList<>(); rule.notDomains.add(d.substring(1)); }
                        else { if (rule.domains == null) rule.domains = new ArrayList<>(); rule.domains.add(d); }
                    }
                } else if (TYPES.contains(type)) {
                    if (neg) { if (rule.notTypes == null) rule.notTypes = new HashSet<>(); rule.notTypes.add(type); }
                    else { if (rule.types == null) rule.types = new HashSet<>(); rule.types.add(type); }
                } else if ((name.equals("redirect") || name.equals("redirect-rule")) && !exception) rule.redirect = true;
                else if (exception && (name.equals("document") || name.equals("urlblock") || name.equals("elemhide") || name.equals("ehide") || name.equals("generichide") || name.equals("ghide") || name.equals("jsinject"))) {
                    rule.page = true;
                    if (name.equals("document")) rule.pageDocument = true;
                    else if (name.equals("jsinject")) rule.pageJsinject = true;
                    else if (name.equals("urlblock")) rule.pageUrlblock = true;
                    else if (name.equals("elemhide") || name.equals("ehide")) rule.pageElemhide = true;
                    else rule.pageGenerichide = true;
                } else if (IGNORED_OPTS.contains(name)) continue;
                else return;
            }
        }
        if (rule.redirect && rule.types != null && !rule.types.contains("script")) rule.redirect = false;
        String lower = p.toLowerCase(Locale.ROOT);
        Matcher pure = PURE.matcher(lower);
        if (pure.find() && opts.isEmpty()) {
            String h = pure.group(1);
            if (h.endsWith(".")) h = h.substring(0, h.length() - 1);
            (exception ? pureExcept : pureHosts).add(h);
            netCount++;
            return;
        }
        Matcher hostM = HOST_RULE.matcher(lower);
        if (hostM.find() && hostM.group(1).contains(".") && !rule.page) {
            String host = hostM.group(1);
            if (host.endsWith(".")) host = host.substring(0, host.length() - 1);
            String rest = hostM.group(2);
            rule.host = host;
            if (rest.isEmpty() || rest.equals("^") || rest.equals("^|")) rule.re = null;
            else rule.re = compilePattern("|" + rest, false);
            List<NetRule> list = byHost.get(host);
            if (list == null) byHost.put(host, list = new ArrayList<>());
            list.add(rule);
        } else {
            rule.re = lower.startsWith("||") ? compilePattern(lower.substring(2), true) : compilePattern(lower, false);
            String tok = lower.startsWith("||") ? bestToken("|" + lower.substring(2)) : bestToken(lower);
            if (tok != null) { List<NetRule> l = byToken.get(tok); if (l == null) byToken.put(tok, l = new ArrayList<>()); l.add(rule); }
            else generic.add(rule);
        }
        netCount++;
    }

    // ------------------------------------------------------------------ matching
    private boolean applies(NetRule r, String type, String pageHost, String reqHost, boolean third, String urlLower, int hostIdx) {
        if (r.thirdParty != null && r.thirdParty != third) return false;
        if (r.types != null && !r.types.contains(type)) return false;
        if (r.notTypes != null && r.notTypes.contains(type)) return false;
        if (r.types == null && type.equals("document") && !r.page) return false;
        String ph = pageHost != null ? pageHost : reqHost;
        if (r.domains != null && !hostMatches(ph, r.domains)) return false;
        if (r.notDomains != null && hostMatches(ph, r.notDomains)) return false;
        if (r.host != null) {
            if (r.re == null) return true;
            return r.re.test(jsSlice(urlLower, hostIdx + reqHost.length()));
        }
        return r.re.test(urlLower);
    }

    /** JavaScript's s.slice(from): a negative start counts from the end. */
    private static String jsSlice(String s, int from) {
        int len = s.length();
        int a = from < 0 ? Math.max(0, len + from) : Math.min(from, len);
        return s.substring(a);
    }

    private interface Visit { boolean rule(NetRule r); }

    private void candidates(String urlLower, String host, Visit fn, List<String> suffixes) {
        for (String h : suffixes) {
            List<NetRule> l = byHost.get(h);
            if (l != null) for (NetRule r : l) if (fn.rule(r)) return;
        }
        HashSet<String> seen = new HashSet<>();
        int i = 0, n = urlLower.length();
        while (i <= n) {
            int j = i;
            while (j < n && tokenChar(urlLower.charAt(j))) j++;
            if (j - i >= 3) {
                String t = urlLower.substring(i, j);
                if (seen.add(t)) {
                    List<NetRule> l = byToken.get(t);
                    if (l != null) for (NetRule r : l) if (fn.rule(r)) return;
                }
            }
            i = j + 1;
        }
        for (NetRule r : generic) if (fn.rule(r)) return;
    }

    /** Host of an absolute URL as the WHATWG parser gives it for the URLs a browser engine requests, or null. */
    static String hostOf(String url) {
        int sep = url.indexOf("://");
        if (sep <= 0) return null;
        String scheme = url.substring(0, sep).toLowerCase(Locale.ROOT);
        if (!scheme.equals("http") && !scheme.equals("https") && !scheme.equals("ws") && !scheme.equals("wss")) return null;
        int start = sep + 3, end = url.length();
        for (int i = start; i < url.length(); i++) { char c = url.charAt(i); if (c == '/' || c == '?' || c == '#' || c == '\\') { end = i; break; } }
        String auth = url.substring(start, end);
        int at = auth.lastIndexOf('@');
        if (at >= 0) auth = auth.substring(at + 1);
        if (auth.startsWith("[")) { int rb = auth.indexOf(']'); return rb > 0 ? auth.substring(0, rb + 1).toLowerCase(Locale.ROOT) : null; }
        int colon = auth.indexOf(':');
        if (colon >= 0) auth = auth.substring(0, colon);
        if (auth.isEmpty()) return null;
        return auth.toLowerCase(Locale.ROOT);
    }

    public Result match(String url, String type, String pageHost) {
        String host = hostOf(url);
        if (host == null) return Result.NONE;
        String urlLower = url.toLowerCase(Locale.ROOT);
        int hostIdx = urlLower.indexOf(host);
        boolean third = isThirdParty(host, pageHost);
        if (pageHost != null && !pageHost.isEmpty() && pageException(pageHost, "urlblock")) return Result.NONE;
        List<String> sfx = hostSuffixes(host);
        final NetRule[] found = new NetRule[3]; // block, important, exception
        candidates(urlLower, host, (r) -> {
            if (r.page) return false;
            if (!applies(r, type, pageHost, host, third, urlLower, hostIdx)) return false;
            if (r.exception) { if (found[2] == null) found[2] = r; }
            else if (r.important) { found[1] = r; return true; }
            else if (found[0] == null) found[0] = r;
            return false;
        }, sfx);
        if (found[1] != null) return new Result(true, found[1].redirect);
        boolean pureEx = false;
        if (!type.equals("document")) for (String h : sfx) if (pureExcept.has(h)) { pureEx = true; break; }
        if (found[2] != null || pureEx) return Result.NONE;
        if (found[0] != null) return new Result(true, found[0].redirect);
        if (!type.equals("document")) for (String h : sfx) if (pureHosts.has(h)) return new Result(true, false);
        if (third) {
            boolean dns = false, dnsEx = false;
            for (String h : sfx) { if (dnsHosts.has(h)) dns = true; if (dnsExcept.has(h)) dnsEx = true; }
            if (dns && !dnsEx) return new Result(true, false);
        }
        return Result.NONE;
    }

    /** Host-level check where only the host name is known: the DNS-style list and plain ||host^ rules. */
    public boolean blocksHost(String hostname) {
        String h0 = hostname.toLowerCase(Locale.ROOT);
        if (h0.endsWith(".")) h0 = h0.substring(0, h0.length() - 1);
        List<String> sfx = hostSuffixes(h0);
        for (String h : sfx) if (dnsExcept.has(h) || pureExcept.has(h)) return false;
        for (String h : sfx) if (dnsHosts.has(h) || pureHosts.has(h)) return true;
        return false;
    }

    /** Page-level exceptions ($document, $urlblock, $elemhide, $generichide) for a page host. */
    public boolean pageException(String pageHost, String kind) {
        String url = "https://" + pageHost + "/";
        final boolean[] found = { false };
        candidates(url, pageHost, (r) -> {
            if (!r.page || !r.exception) return false;
            boolean flag = r.pageDocument || (kind.equals("urlblock") && r.pageUrlblock) || (kind.equals("elemhide") && r.pageElemhide) || (kind.equals("jsinject") && r.pageJsinject)
                || (kind.equals("generichide") && (r.pageGenerichide || r.pageElemhide));
            if (!flag) return false;
            if (r.domains != null && !hostMatches(pageHost, r.domains)) return false;
            if (r.host != null ? (r.re == null || r.re.test("/")) : r.re.test(url)) { found[0] = true; return true; }
            return false;
        }, hostSuffixes(pageHost));
        return found[0];
    }

    /** Every generic hiding rule as a stylesheet (one rule per selector). */
    public String genericCss() {
        String cached = genericCssCache;
        if (cached != null) return cached;
        StringBuilder sb = new StringBuilder();
        for (String s : genericHide) if (!genericHideExcept.contains(s)) { if (sb.length() > 0) sb.append('\n'); sb.append(s).append("{display:none!important}"); }
        genericCssCache = sb.toString();
        return genericCssCache;
    }

    public static final class SiteCss { public final String css; public final List<String> unhide; SiteCss(String css, List<String> unhide) { this.css = css; this.unhide = unhide; } }

    /** Site-specific hiding rules for a page, minus that site's exceptions; generic exceptions listed separately. */
    public SiteCss siteCss(String pageHost) {
        LinkedHashSet<String> sels = new LinkedHashSet<>();
        LinkedHashSet<String> except = new LinkedHashSet<>();
        for (String h : hostSuffixes(pageHost)) {
            LinkedHashSet<String> a = siteHide.get(h);
            if (a != null) sels.addAll(a);
            LinkedHashSet<String> b = siteHideExcept.get(h);
            if (b != null) except.addAll(b);
        }
        StringBuilder sb = new StringBuilder();
        for (String s : sels) if (!except.contains(s)) { if (sb.length() > 0) sb.append('\n'); sb.append(s).append("{display:none!important}"); }
        List<String> unhide = new ArrayList<>();
        for (String s : except) if (genericHide.contains(s)) unhide.add(s);
        return new SiteCss(sb.toString(), unhide);
    }

    public int genericSelectors() { return genericHide.size(); }

    /**
     * Scriptlets for a page, each a JSON array ["name", …args]: the site's rules and its parent domains', `site.*` forms
     * included, minus exceptions; none when the site turned them off ($jsinject / $document exceptions).
     */
    public List<String> siteScriptlets(String pageHost) {
        List<String> found = new ArrayList<>();
        if (pageHost == null || pageHost.isEmpty() || pageException(pageHost, "jsinject")) return found;
        List<String> keys = new ArrayList<>(hostSuffixes(pageHost));
        String domain = psl.getDomain(pageHost);
        if (domain != null && domain.indexOf('.') >= 0) {
            String suffix = domain.substring(domain.indexOf('.') + 1);
            if (pageHost.endsWith("." + suffix)) for (String h : hostSuffixes(pageHost.substring(0, pageHost.length() - suffix.length() - 1))) keys.add(h + ".*");
        }
        Set<String> seen = new HashSet<>();
        Set<String> except = new HashSet<>(scriptExceptGeneric);
        for (String h : keys) {
            LinkedHashSet<String> a = scripts.get(h);
            if (a != null) for (String k : a) if (seen.add(k)) found.add(k);
            LinkedHashSet<String> b = scriptExcept.get(h);
            if (b != null) except.addAll(b);
        }
        if (except.contains("*")) return new ArrayList<>();
        List<String> out = new ArrayList<>();
        for (String k : found) if (!except.contains(k) && !except.contains("n:" + scriptName.get(k))) out.add(k);
        return out;
    }
}
