// In-memory only, not persisted — a restart clearing the counters is an
// acceptable reset for a brute-force guard, and this is exactly the kind of
// state that shouldn't survive on disk. Keyed by client IP, capped in size
// so a spoofed-IP flood can't grow this map unboundedly.
const MAX_TRACKED_IPS = 1000;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;

const failedAttempts = new Map<string, number[]>();

// Seconds until this IP may try again, or 0 if it's not currently limited.
export function rateLimited(ip: string): number {
  const now = Date.now();
  const existing = failedAttempts.get(ip);
  const attempts = (existing ?? []).filter((t) => now - t < WINDOW_MS);
  // Only write back to the map when there's something to track — an empty
  // window for an IP with no prior failures shouldn't mint a new entry.
  // Without this, every distinct (or X-Forwarded-For-spoofed, when
  // CORTEX_TRUST_PROXY=1) IP hitting /auth/login grows the map regardless of
  // MAX_TRACKED_IPS, since that cap is only enforced in recordFailedAttempt.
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
