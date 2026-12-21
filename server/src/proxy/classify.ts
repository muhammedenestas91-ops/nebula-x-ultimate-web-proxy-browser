/**
 * Distinguishes "the site is asking for human verification / refusing us"
 * from network failures, so the UI can explain it honestly.
 * Detection only — NEBULA never tries to solve or hide a challenge.
 */
export type Classification = "ok" | "captcha" | "rate_limited" | "forbidden" | "server_error" | "not_found";

const CHALLENGE_URL = /(\/sorry\/index|\/recaptcha\/|\/cdn-cgi\/challenge-platform|captcha|\/challenge\b|hcaptcha\.com|challenges\.cloudflare\.com|\/_Incapsula_Resource|perimeterx|px-captcha|datadome)/i;

export function classifyResponse(status: number, url: URL, headers: Record<string, string | string[] | undefined>, location?: string | null): Classification {
  if (location && CHALLENGE_URL.test(location)) return "captcha";
  if (CHALLENGE_URL.test(url.pathname + url.search) && status < 500) return "captcha";
  if (status === 429) return "rate_limited";
  if (status === 403) {
    if (headers["cf-mitigated"] === "challenge" || String(headers["server"] ?? "").toLowerCase().includes("cloudflare") && headers["cf-mitigated"]) return "captcha";
    return "forbidden";
  }
  if (status === 404) return "not_found";
  if (status >= 500) return "server_error";
  return "ok";
}

/** Sniff the beginning of an HTML body for challenge markers. */
export function sniffChallenge(htmlHead: string): boolean {
  return /g-recaptcha|www\.google\.com\/recaptcha|hcaptcha\.com\/1\/api|challenges\.cloudflare\.com\/turnstile|cf-challenge|id="captcha-form"|unusual traffic from your computer network|anomaly-modal|bots use DuckDuckGo too/i.test(htmlHead);
}
