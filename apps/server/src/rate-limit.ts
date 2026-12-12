// In-memory rate limits (02-01, section 7). The server is one process, so counting in memory is enough.

/** Allows `limit` hits per key in any sliding window of `windowMs`. */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  private lastSweep = 0;

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  /** Counts a hit and returns true, or returns false without counting when the key has used up its window. */
  take(key: string, now: number): boolean {
    this.sweep(now);
    const since = now - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((at) => at > since);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }

  /** Milliseconds until `key` may be counted again; 0 when it may be now. */
  waitMs(key: string, now: number): number {
    const since = now - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((at) => at > since);
    if (recent.length < this.limit) return 0;
    // Hits are kept oldest first; a slot opens when the hit `limit` places from the end leaves the window.
    const opening = recent[recent.length - this.limit] ?? now;
    return opening + this.windowMs - now;
  }

  /** Drops keys with no hit in the window, at most once per window, so that keys of past clients do not pile up. */
  private sweep(now: number): void {
    if (now - this.lastSweep < this.windowMs) return;
    this.lastSweep = now;
    const since = now - this.windowMs;
    for (const [key, times] of this.hits) {
      if (!times.some((at) => at > since)) this.hits.delete(key);
    }
  }

  /** Number of keys held, for tests of the sweep. */
  get size(): number {
    return this.hits.size;
  }
}
