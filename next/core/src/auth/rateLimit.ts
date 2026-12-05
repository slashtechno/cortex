// Login attempts, in memory. Per address: a lockout after a few failures. In total: attempts are verified one at a time,
// each after a delay that grows with recent attempts, and only a few may wait, so a flood slows guessing without locking the owner out.
const MAX_TRACKED = 1000;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const DELAY_STEP_MS = 250;
const MAX_DELAY_MS = 5000;
const MAX_WAITING = 5;

export function createRateLimit(now: () => number = Date.now) {
  const failed = new Map<string, number[]>();
  let total: number[] = [];
  let tail: Promise<unknown> = Promise.resolve();
  let waiting = 0;
  const recent = (list: number[]) => list.filter((t) => now() - t < WINDOW_MS);
  return {
    /** Seconds until this address may try again; 0 when it is not limited. */
    retryAfter(ip: string): number {
      const mine = recent(failed.get(ip) ?? []);
      if (mine.length) failed.set(ip, mine);
      else failed.delete(ip);
      return mine.length < MAX_ATTEMPTS ? 0 : Math.ceil((WINDOW_MS - (now() - mine[0]!)) / 1000);
    },
    /** Seconds to come back after when too many attempts already wait their turn; 0 when this one may queue. */
    queueFull: () => (waiting >= MAX_WAITING ? Math.ceil(MAX_DELAY_MS / 1000) : 0),
    /** Records an attempt for the address and in total, and takes its place in the queue, before anything awaits. */
    attempt(ip: string) {
      const at = now();
      waiting++;
      total.push(at);
      if (total.length > MAX_TRACKED) total = total.slice(-MAX_TRACKED);
      if (!failed.has(ip) && failed.size >= MAX_TRACKED) failed.delete(failed.keys().next().value!);
      failed.set(ip, [...(failed.get(ip) ?? []), at]);
      return {
        succeeded() {
          failed.delete(ip);
          const i = total.lastIndexOf(at);
          if (i >= 0) total.splice(i, 1);
        },
      };
    },
    /** Runs an attempt's check after every earlier one, waiting first in proportion to the other recent attempts. */
    serial<T>(sleep: (ms: number) => Promise<void>, fn: () => Promise<T>): Promise<T> {
      const run = tail.then(async () => {
        total = recent(total);
        const delay = Math.min(MAX_DELAY_MS, (total.length - 1) * DELAY_STEP_MS);
        if (delay > 0) await sleep(delay);
        return fn();
      });
      tail = run.catch(() => {}).finally(() => waiting--);
      return run;
    },
  };
}
