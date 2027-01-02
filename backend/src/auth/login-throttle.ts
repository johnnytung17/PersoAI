/** At most `max` events per key within `windowMs`. In memory, like LoginThrottle. */
export class RateLimit {
  private readonly hits = new Map<string, number[]>();
  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  private recent(key: string): number[] {
    return (this.hits.get(key) ?? []).filter((t) => Date.now() - t < this.windowMs);
  }

  full(key: string): boolean {
    return this.recent(key).length >= this.max;
  }

  add(key: string): void {
    if (this.hits.size > 5000) for (const k of this.hits.keys()) if (!this.recent(k).length) this.hits.delete(k);
    this.hits.set(key, [...this.recent(key), Date.now()]);
  }
}

const WINDOW_MS = 15 * 60_000;
const PER_ACCOUNT = 8; // wrong passwords for one email from one address
const PER_IP = 50; // wrong passwords from one address, any email
const PER_ACCOUNT_ALL = 30; // wrong passwords for one email from all addresses together
const KNOWN_MAX = 5000;

/**
 * Limits password guessing. An attempt is counted before the password is checked and taken back when it was right, so parallel
 * guesses cannot slip past. Counted per email AND address, and per email from everywhere. That last limit does
 * not apply to an address that has logged in to the account before, so strangers cannot lock the owner out of their usual
 * place; from a new one the owner can still use the code by email or Google. Kept in memory: a backend restart clears it.
 */
export class LoginThrottle {
  private readonly hits = new Map<string, number[]>();
  /** `email|address` pairs that have logged in, oldest first. */
  private readonly known = new Set<string>();

  private recent(key: string, now: number): number[] {
    return (this.hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  }

  /** Counts an attempt. Returns 0 when it may go ahead, otherwise the minutes to wait. */
  begin(email: string, ip: string, now = Date.now()): number {
    if (this.hits.size > 5000) for (const [k, v] of this.hits) if (!v.some((t) => now - t < WINDOW_MS)) this.hits.delete(k);
    const keys: [string, number][] = [[`${email}|${ip}`, PER_ACCOUNT], [`|${ip}`, PER_IP]];
    if (!this.known.has(`${email}|${ip}`)) keys.push([`${email}|*`, PER_ACCOUNT_ALL]);
    for (const [key, max] of keys) {
      const r = this.recent(key, now);
      if (r.length >= max) return Math.max(1, Math.ceil((r[r.length - max] + WINDOW_MS - now) / 60_000));
    }
    for (const [key] of keys) this.hits.set(key, [...this.recent(key, now), now]);
    return 0;
  }

  /** The password was right: forget this account's wrong attempts and this attempt's count for the address. */
  success(email: string, ip: string): void {
    const pair = `${email}|${ip}`;
    this.hits.delete(pair);
    this.hits.get(`|${ip}`)?.pop();
    if (!this.known.delete(pair)) this.hits.get(`${email}|*`)?.pop();
    this.known.add(pair);
    if (this.known.size > KNOWN_MAX) this.known.delete(this.known.values().next().value as string);
  }

  /** The account got a new password by email code: its owner may log in at once. */
  clear(email: string): void {
    for (const k of this.hits.keys()) if (k.startsWith(`${email}|`)) this.hits.delete(k);
  }
}
