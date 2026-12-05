// Failed logins, in memory. Per address: a lockout after a few. In total: a delay that grows with each failure, so rotating
// addresses slows guessing without ever locking the owner out.
const MAX_TRACKED = 1000;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const DELAY_STEP_MS = 250;
const MAX_DELAY_MS = 5000;

export function createRateLimit(now: () => number = Date.now) {
  const failed = new Map<string, number[]>();
  let total: number[] = [];
  const recent = (list: number[]) => list.filter((t) => now() - t < WINDOW_MS);
  return {
    /** Seconds until this address may try again; 0 when it is not limited. */
    retryAfter(ip: string): number {
      const mine = recent(failed.get(ip) ?? []);
      if (mine.length) failed.set(ip, mine);
      else failed.delete(ip);
      return mine.length < MAX_ATTEMPTS ? 0 : Math.ceil((WINDOW_MS - (now() - mine[0]!)) / 1000);
    },
    /** Milliseconds every attempt waits, from recent failures across all addresses. */
    delay(): number {
      total = recent(total);
      return Math.min(MAX_DELAY_MS, total.length * DELAY_STEP_MS);
    },
    fail(ip: string) {
      total.push(now());
      if (total.length > MAX_TRACKED) total = total.slice(-MAX_TRACKED);
      if (!failed.has(ip) && failed.size >= MAX_TRACKED) failed.delete(failed.keys().next().value!);
      failed.set(ip, [...(failed.get(ip) ?? []), now()]);
    },
    clear(ip: string) {
      failed.delete(ip);
    },
  };
}
