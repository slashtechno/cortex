// Failed logins per client address, in memory and capped, so a flood of spoofed addresses cannot grow it without bound.
const MAX_TRACKED = 1000;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;

export function createRateLimit(now: () => number = Date.now) {
  const failed = new Map<string, number[]>();
  return {
    /** Seconds until this address may try again; 0 when it is not limited. */
    retryAfter(ip: string): number {
      const recent = (failed.get(ip) ?? []).filter((t) => now() - t < WINDOW_MS);
      if (recent.length) failed.set(ip, recent);
      else failed.delete(ip);
      return recent.length < MAX_ATTEMPTS ? 0 : Math.ceil((WINDOW_MS - (now() - recent[0]!)) / 1000);
    },
    fail(ip: string) {
      if (!failed.has(ip) && failed.size >= MAX_TRACKED) failed.delete(failed.keys().next().value!);
      failed.set(ip, [...(failed.get(ip) ?? []), now()]);
    },
    clear(ip: string) {
      failed.delete(ip);
    },
  };
}
