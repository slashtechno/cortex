// Failed logins per client address and in total, in memory. The total caps what rotating or spoofed addresses can try.
const MAX_TRACKED = 1000;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const MAX_TOTAL = 30;

export function createRateLimit(now: () => number = Date.now) {
  const failed = new Map<string, number[]>();
  let total: number[] = [];
  const recent = (list: number[]) => list.filter((t) => now() - t < WINDOW_MS);
  const wait = (list: number[]) => Math.ceil((WINDOW_MS - (now() - list[0]!)) / 1000);
  return {
    /** Seconds until this address may try again; 0 when it is not limited. */
    retryAfter(ip: string): number {
      total = recent(total);
      if (total.length >= MAX_TOTAL) return wait(total);
      const mine = recent(failed.get(ip) ?? []);
      if (mine.length) failed.set(ip, mine);
      else failed.delete(ip);
      return mine.length < MAX_ATTEMPTS ? 0 : wait(mine);
    },
    fail(ip: string) {
      total.push(now());
      if (!failed.has(ip) && failed.size >= MAX_TRACKED) failed.delete(failed.keys().next().value!);
      failed.set(ip, [...(failed.get(ip) ?? []), now()]);
    },
    clear(ip: string) {
      failed.delete(ip);
    },
  };
}
