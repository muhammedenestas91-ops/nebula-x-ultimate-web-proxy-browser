/** Token bucket rate limiter keyed by an arbitrary string (IP, session...). */
export class RateLimiter {
  private buckets = new Map<string, { tokens: number; at: number }>();
  constructor(private perMinute: number, private burst = Math.max(10, Math.ceil(perMinute / 5))) {
    const t = setInterval(() => this.sweep(), 60_000);
    t.unref();
  }
  take(key: string, n = 1, now = Date.now()): boolean {
    let b = this.buckets.get(key);
    if (!b) { b = { tokens: this.burst, at: now }; this.buckets.set(key, b); }
    b.tokens = Math.min(this.burst, b.tokens + ((now - b.at) / 60_000) * this.perMinute);
    b.at = now;
    if (b.tokens < n) return false;
    b.tokens -= n;
    return true;
  }
  private sweep() {
    const now = Date.now();
    for (const [k, b] of this.buckets) if (now - b.at > 10 * 60_000) this.buckets.delete(k);
  }
}

/** Per-key concurrency limiter with a bounded wait. */
export class KeyedSemaphore {
  private active = new Map<string, number>();
  private queues = new Map<string, Array<() => void>>();
  constructor(private max: number, private maxWaitMs = 30_000) {}
  async acquire(key: string): Promise<() => void> {
    const n = this.active.get(key) ?? 0;
    if (n < this.max) {
      this.active.set(key, n + 1);
      return this.releaser(key);
    }
    await new Promise<void>((resolve, reject) => {
      const q = this.queues.get(key) ?? [];
      if (q.length > this.max * 4) return reject(new Error("queue full"));
      const timer = setTimeout(() => {
        const i = q.indexOf(go);
        if (i >= 0) q.splice(i, 1);
        reject(new Error("queue timeout"));
      }, this.maxWaitMs);
      const go = () => { clearTimeout(timer); resolve(); };
      q.push(go);
      this.queues.set(key, q);
    });
    return this.releaser(key);
  }
  private releaser(key: string) {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const q = this.queues.get(key);
      const next = q?.shift();
      if (next) { next(); return; } // hand the slot over
      if (q && q.length === 0) this.queues.delete(key);
      const n = (this.active.get(key) ?? 1) - 1;
      if (n <= 0) this.active.delete(key); else this.active.set(key, n);
    };
  }
  inUse(key: string) { return this.active.get(key) ?? 0; }
  get totalActive() { let t = 0; for (const v of this.active.values()) t += v; return t; }
}
