// Mehmet Mert Seyhan, 2300007247
const WINDOW_MS = 60_000;
const MAX_FAILURES = 5;

/** Fixed windows start at the first failure; blocked attempts do not extend them. */
export class LoginRateLimiter {
  private failures = new Map<string, { count: number; resetAt: number }>();
  private queues = new Map<string, Promise<void>>();
  private nextSweep = 0;

  constructor(private now: () => number = Date.now) {}

  private entry(email: string) {
    const now = this.now();
    if (now >= this.nextSweep) {
      for (const [key, entry] of this.failures) {
        if (entry.resetAt <= now) this.failures.delete(key);
      }
      this.nextSweep = now + WINDOW_MS;
    }
    const key = email.toLowerCase();
    const entry = this.failures.get(key);
    if (entry && entry.resetAt <= now) {
      this.failures.delete(key);
      return undefined;
    }
    return entry;
  }

  retryAfter(email: string): number {
    const entry = this.entry(email);
    return entry && entry.count >= MAX_FAILURES
      ? Math.ceil((entry.resetAt - this.now()) / 1000)
      : 0;
  }

  recordFailure(email: string) {
    const entry = this.entry(email);
    if (entry) {
      entry.count++;
    } else {
      this.failures.set(email.toLowerCase(), {
        count: 1,
        resetAt: this.now() + WINDOW_MS,
      });
    }
  }

  clear(email: string) {
    this.failures.delete(email.toLowerCase());
  }

  /** Serialize checks for the same email so parallel password checks cannot bypass the limit. */
  async use<T>(email: string, operation: () => Promise<T>): Promise<T> {
    const key = email.toLowerCase();
    const previous = this.queues.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.queues.set(key, current);
    await previous;
    try {
      return await operation();
    } finally {
      release();
      if (this.queues.get(key) === current) this.queues.delete(key);
    }
  }
}
