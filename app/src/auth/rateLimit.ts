// In-memory only — a restart clearing counters is an acceptable reset for a brute-force
// guard. Keyed by client IP, capped in size so a spoofed-IP flood can't grow this unboundedly.
const MAX_TRACKED_IPS = 1000;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;

const failedAttempts = new Map<string, number[]>();

// Seconds until this IP may try again, or 0 if it's not currently limited.
export function rateLimited(ip: string): number {
  const now = Date.now();
  const existing = failedAttempts.get(ip);
  const attempts = (existing ?? []).filter((t) => now - t < WINDOW_MS);
  // Only write back when there's something to track, or every distinct/spoofed IP hitting
  // /auth/login would grow the map regardless of MAX_TRACKED_IPS (enforced only below).
  if (attempts.length > 0) {
    failedAttempts.set(ip, attempts);
  } else if (existing) {
    failedAttempts.delete(ip);
  }
  if (attempts.length < MAX_ATTEMPTS) return 0;
  return Math.ceil((WINDOW_MS - (now - attempts[0]!)) / 1000);
}

export function recordFailedAttempt(ip: string): void {
  if (!failedAttempts.has(ip) && failedAttempts.size >= MAX_TRACKED_IPS) {
    const oldest = failedAttempts.keys().next().value;
    if (oldest !== undefined) failedAttempts.delete(oldest);
  }
  const attempts = failedAttempts.get(ip) ?? [];
  attempts.push(Date.now());
  failedAttempts.set(ip, attempts);
}

export function clearFailedAttempts(ip: string): void {
  failedAttempts.delete(ip);
}
