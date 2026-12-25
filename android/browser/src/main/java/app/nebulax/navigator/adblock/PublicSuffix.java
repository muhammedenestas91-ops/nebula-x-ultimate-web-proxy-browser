package app.nebulax.navigator.adblock;

import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Registrable domain ("eTLD+1") of a host name from the Public Suffix List, ICANN section: the same answers as
 * tldts' getDomain() used by the website's filter engine (default options), including its handling of IP addresses
 * and invalid host names, so first- and third-party decisions agree on both platforms.
 */
public final class PublicSuffix {
    private final Set<String> rules = new HashSet<>();
    private final Set<String> wildcards = new HashSet<>();
    private final Set<String> exceptions = new HashSet<>();

    /** @param list the list's text; only the ICANN section (before "===BEGIN PRIVATE DOMAINS===") is used. */
    public PublicSuffix(String list) {
        int i = 0;
        while (i < list.length()) {
            int j = list.indexOf('\n', i);
            if (j < 0) j = list.length();
            String line = list.substring(i, j).trim();
            i = j + 1;
            if (line.contains("===BEGIN PRIVATE DOMAINS===")) break;
            if (line.isEmpty() || line.startsWith("//")) continue;
            int sp = line.indexOf(' ');
            if (sp >= 0) line = line.substring(0, sp);
            line = toAscii(line.toLowerCase(Locale.ROOT));
            if (line.startsWith("!")) exceptions.add(line.substring(1));
            else if (line.startsWith("*.")) wildcards.add(line.substring(2));
            else rules.add(line);
        }
    }

    private static String toAscii(String rule) {
        for (int k = 0; k < rule.length(); k++) {
            if (rule.charAt(k) > 127) {
                try { return java.net.IDN.toASCII(rule, java.net.IDN.ALLOW_UNASSIGNED); } catch (IllegalArgumentException e) { return rule; }
            }
        }
        return rule;
    }

    /** The registrable domain of a host, or null (IP addresses, public suffixes themselves, invalid names). */
    public String getDomain(String host) {
        if (host == null) return null;
        String h = host.toLowerCase(Locale.ROOT);
        int end = h.length();
        while (end > 1 && h.charAt(end - 1) == '.') end--;
        if (end != h.length()) h = h.substring(0, end);
        if (h.isEmpty() || h.indexOf(':') >= 0 || h.startsWith("[")) return null;
        if (endsInNumber(h)) return null; // an IPv4 address, or a name a browser would refuse
        if (!isValid(h)) return null;
        String suffix = publicSuffix(h);
        int leadingDots = 0;
        while (leadingDots < h.length() && h.charAt(leadingDots) == '.') leadingDots++;
        if (suffix.length() == h.length() - leadingDots) return null;
        int psi = h.length() - suffix.length() - 2;
        int lastDot = psi < 0 ? -1 : h.lastIndexOf('.', psi);
        return lastDot == -1 ? h : h.substring(lastDot + 1);
    }

    /** The longest matching rule; an exception rule wins wherever it matches and gives up its first label; default "*". */
    private String publicSuffix(String h) {
        String best = null;
        int pos = 0;
        while (true) {
            String cand = h.substring(pos);
            if (exceptions.contains(cand)) {
                int dot = cand.indexOf('.');
                return dot < 0 ? cand : cand.substring(dot + 1);
            }
            int dot = h.indexOf('.', pos);
            if (best == null && (rules.contains(cand) || (dot >= 0 && wildcards.contains(h.substring(dot + 1))))) best = cand;
            if (dot < 0) break;
            pos = dot + 1;
        }
        if (best != null) return best;
        int last = h.lastIndexOf('.');
        return last < 0 ? h : h.substring(last + 1);
    }

    /** WHATWG URL: a host whose last label is a number (decimal, or 0x hex) is an IPv4 address or invalid. */
    private static boolean endsInNumber(String h) {
        int dot = h.lastIndexOf('.');
        String last = h.substring(dot + 1);
        if (last.isEmpty()) {
            if (dot <= 0) return false;
            int prev = h.lastIndexOf('.', dot - 1);
            last = h.substring(prev + 1, dot);
            if (last.isEmpty()) return false;
        }
        boolean digits = true;
        for (int k = 0; k < last.length(); k++) { char c = last.charAt(k); if (c < '0' || c > '9') { digits = false; break; } }
        if (digits) return true;
        if (last.length() >= 2 && last.charAt(0) == '0' && (last.charAt(1) == 'x' || last.charAt(1) == 'X')) {
            for (int k = 2; k < last.length(); k++) if (Character.digit(last.charAt(k), 16) < 0) return false;
            return true;
        }
        return false;
    }

    private static boolean validAscii(int c) { return (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c > 127; }

    /** Structural host name check (same rules as tldts' isValid). */
    static boolean isValid(String h) {
        if (h.length() > 255 || h.isEmpty()) return false;
        int c0 = h.charAt(0);
        if (!validAscii(c0) && c0 != 46 && c0 != 95) return false;
        int lastDot = -1, lastChar = -1;
        for (int i = 0; i < h.length(); i++) {
            int c = h.charAt(i);
            if (c == 46) {
                if (i - lastDot > 64 || lastChar == 46 || lastChar == 45) return false;
                lastDot = i;
            } else if (!(validAscii(c) || c == 45 || c == 95) || (c == 45 && lastChar == 46)) return false;
            lastChar = c;
        }
        return h.length() - lastDot - 1 <= 63 && lastChar != 45;
    }
}
