/**
 * Per-key circuit breaker. Opens after `threshold` consecutive failures,
 * stays open for an exponentially growing cooldown, then lets a single
 * half-open probe through. Success closes it.
 */
interface State { failures: number; openUntil: number; trips: number; probing: boolean }

export class CircuitBreaker {
  private states = new Map<string, State>();
  constructor(private opts = { threshold: 5, baseCooldownMs: 10_000, maxCooldownMs: 5 * 60_000, maxKeys: 10_000 }) {}

  private get(key: string): State {
    let s = this.states.get(key);
    if (!s) {
      if (this.states.size >= this.opts.maxKeys) this.states.delete(this.states.keys().next().value!);
      s = { failures: 0, openUntil: 0, trips: 0, probing: false };
      this.states.set(key, s);
    }
    return s;
  }

  /** Returns true if a request may proceed. */
  allow(key: string, now = Date.now()): boolean {
    const s = this.states.get(key);
    if (!s || s.openUntil === 0) return true;
    if (now < s.openUntil) return false;
    if (s.probing) return false; // one half-open probe at a time
    s.probing = true;
    return true;
  }
  success(key: string) {
    const s = this.states.get(key);
    if (s) { s.failures = 0; s.openUntil = 0; s.trips = 0; s.probing = false; }
  }
  failure(key: string, now = Date.now()) {
    const s = this.get(key);
    s.failures++;
    if (s.probing || s.failures >= this.opts.threshold) {
      s.trips++;
      s.openUntil = now + Math.min(this.opts.maxCooldownMs, this.opts.baseCooldownMs * 2 ** (s.trips - 1));
      s.failures = 0;
    }
    s.probing = false;
  }
  state(key: string, now = Date.now()): "closed" | "open" | "half-open" {
    const s = this.states.get(key);
    if (!s || s.openUntil === 0) return "closed";
    return now < s.openUntil ? "open" : "half-open";
  }
  retryAfterMs(key: string, now = Date.now()) {
    const s = this.states.get(key);
    return s ? Math.max(0, s.openUntil - now) : 0;
  }
  get openCount() { const now = Date.now(); let n = 0; for (const s of this.states.values()) if (s.openUntil > now) n++; return n; }
}

/** Exponential backoff with full jitter, capped. */
export function backoffDelay(attempt: number, baseMs = 100, capMs = 2_000, rnd = Math.random): number {
  return Math.round(rnd() * Math.min(capMs, baseMs * 2 ** attempt));
}
