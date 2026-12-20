/** Rolling sample window with percentile helpers. Fixed memory (ring buffer). */
export interface Sample { at: number; ttfb: number; total: number; bytes: number; ok: boolean; timeout: boolean }

export class SampleWindow {
  private buf: Sample[] = [];
  private i = 0;
  constructor(private size = 200) {}
  push(s: Sample) {
    if (this.buf.length < this.size) this.buf.push(s);
    else { this.buf[this.i] = s; this.i = (this.i + 1) % this.size; }
  }
  get samples() { return this.buf; }
  get count() { return this.buf.length; }
  summary(windowMs = 5 * 60_000) {
    const now = Date.now();
    const recent = this.buf.filter((s) => now - s.at <= windowMs);
    const ok = recent.filter((s) => s.ok);
    const ttfbs = ok.map((s) => s.ttfb).sort((a, b) => a - b);
    const big = ok.filter((s) => s.bytes >= 32 * 1024 && s.total > s.ttfb);
    const bytes = big.reduce((a, s) => a + s.bytes, 0);
    const secs = big.reduce((a, s) => a + (s.total - s.ttfb), 0) / 1000;
    return {
      n: recent.length,
      successRate: recent.length ? ok.length / recent.length : null,
      timeoutRate: recent.length ? recent.filter((s) => s.timeout).length / recent.length : null,
      avgTtfb: ttfbs.length ? ttfbs.reduce((a, b) => a + b, 0) / ttfbs.length : null,
      p50Ttfb: percentile(ttfbs, 50),
      p95Ttfb: percentile(ttfbs, 95),
      p99Ttfb: percentile(ttfbs, 99),
      throughputBps: secs > 0 ? bytes / secs : null,
    };
  }
}

export function percentile(sorted: number[], p: number): number | null {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}
