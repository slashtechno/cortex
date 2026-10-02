// Real HTTP round trips against an in-process server, no mocks. Shared
// DB/auth/vault fixture (see app/test/setup.ts). Tests run in declaration
// order (bun test's default) and share state deliberately — this is one
// continuous login lifecycle (password -> TOTP enroll -> TOTP login ->
// recovery code -> logout), not independent cases, since TOTP setup itself
// requires an authed session.
import { afterAll, expect, test } from "bun:test";
import { Secret, TOTP } from "otpauth";

const { default: app } = await import("../src/index.ts");
const server = Bun.serve({ port: 0, fetch: app.fetch, idleTimeout: 0 });
const base = `http://localhost:${server.port}`;

// Own X-Forwarded-For identity so this file's login attempts can't share a
// rate-limit bucket with any other test file's logins (all sharing one DB
// under the shared fixture) — see setup.ts's comment on why per-file
// isolation isn't available here.
const IP = "10.0.0.1";

afterAll(async () => {
  // Leave the shared auth store back in its pre-enrollment state: TOTP is
  // global to this single-user app's auth.json, which every test file
  // shares (see setup.ts) — if this file leaves TOTP enabled, every other
  // file's plain password login starts failing with 401 the moment it runs
  // after this one.
  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": IP },
    body: JSON.stringify({ password: "testpass123", code: totp.generate() }),
  });
  const cookie = extractCookie(login, "cortex_session");
  if (cookie) {
    await fetch(`${base}/api/auth/totp/disable`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ password: "testpass123" }),
    });
  }
  server.stop(true);
});

function extractCookie(res: Response, name: string): string | undefined {
  const raw = res.headers.getSetCookie?.() ?? [res.headers.get("set-cookie") ?? ""];
  for (const c of raw) if (c.startsWith(`${name}=`)) return c.split(";")[0];
  return undefined;
}

let sessionCookie: string;
let totp: TOTP;
let recoveryCodes: string[];

test("unauthenticated requests are denied", async () => {
  const res = await fetch(`${base}/api/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": IP },
    body: "{}",
  });
  expect(res.status).toBe(401);
});

test("login with the wrong password is rejected", async () => {
  const res = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": IP },
    body: JSON.stringify({ password: "wrong" }),
  });
  expect(res.status).toBe(401);
});

test("login with the correct password sets a session cookie", async () => {
  const res = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": IP },
    body: JSON.stringify({ password: "testpass123" }),
  });
  expect(res.ok).toBe(true);
  sessionCookie = extractCookie(res, "cortex_session")!;
  expect(sessionCookie).toBeTruthy();
});

test("the session cookie authenticates subsequent requests", async () => {
  const res = await fetch(`${base}/api/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: sessionCookie },
    body: "{}",
  });
  expect(res.ok).toBe(true);
});

test("TOTP enroll + confirm issues 8 recovery codes", async () => {
  const setupRes = await fetch(`${base}/api/auth/totp/setup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: sessionCookie },
    body: "{}",
  });
  expect(setupRes.ok).toBe(true);
  const { secret } = (await setupRes.json()) as { secret: string };

  totp = new TOTP({ secret: Secret.fromBase32(secret) });

  const confirmRes = await fetch(`${base}/api/auth/totp/confirm`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: sessionCookie },
    body: JSON.stringify({ code: totp.generate() }),
  });
  expect(confirmRes.ok).toBe(true);
  ({ recoveryCodes } = (await confirmRes.json()) as { recoveryCodes: string[] });
  expect(recoveryCodes.length).toBe(8);
});

test("login now requires a TOTP code", async () => {
  const res = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": IP },
    body: JSON.stringify({ password: "testpass123" }),
  });
  expect(res.status).toBe(401);
});

test("login with a live TOTP code succeeds", async () => {
  const res = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": IP },
    body: JSON.stringify({ password: "testpass123", code: totp.generate() }),
  });
  expect(res.ok).toBe(true);
});

test("a recovery code works once, then is rejected", async () => {
  const recoveryCode = recoveryCodes[0]!;
  const first = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": IP },
    body: JSON.stringify({ password: "testpass123", code: recoveryCode }),
  });
  expect(first.ok).toBe(true);

  const reuse = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": IP },
    body: JSON.stringify({ password: "testpass123", code: recoveryCode }),
  });
  expect(reuse.status).toBe(401);
});

test("'remember this browser' skips the TOTP prompt on the next login", async () => {
  const rememberLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": IP },
    body: JSON.stringify({ password: "testpass123", code: totp.generate(), remember: true }),
  });
  const trustCookie = extractCookie(rememberLogin, "cortex_trust");
  expect(trustCookie).toBeTruthy();

  const trustedLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": IP, Cookie: trustCookie! },
    body: JSON.stringify({ password: "testpass123" }),
  });
  expect(trustedLogin.ok).toBe(true);
});

test("logout revokes the session cookie", async () => {
  const freshLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": IP },
    body: JSON.stringify({ password: "testpass123", code: totp.generate() }),
  });
  const freshCookie = extractCookie(freshLogin, "cortex_session")!;

  const logoutRes = await fetch(`${base}/api/auth/logout`, { method: "POST", headers: { Cookie: freshCookie } });
  expect(logoutRes.ok).toBe(true);

  const afterLogout = await fetch(`${base}/api/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: freshCookie },
    body: "{}",
  });
  expect(afterLogout.status).toBe(401);
});

test("password change rejects the wrong current password", async () => {
  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": IP },
    body: JSON.stringify({ password: "testpass123", code: totp.generate() }),
  });
  const cookie = extractCookie(login, "cortex_session")!;

  const res = await fetch(`${base}/api/auth/password`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ currentPassword: "wrong", newPassword: "newpass456" }),
  });
  expect(res.status).toBe(400);
});

test("password change with the correct current password takes effect immediately, then is restored", async () => {
  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": IP },
    body: JSON.stringify({ password: "testpass123", code: totp.generate() }),
  });
  const cookie = extractCookie(login, "cortex_session")!;

  const changeRes = await fetch(`${base}/api/auth/password`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ currentPassword: "testpass123", newPassword: "newpass456" }),
  });
  expect(changeRes.ok).toBe(true);

  // Old password no longer works...
  const oldLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": IP },
    body: JSON.stringify({ password: "testpass123", code: totp.generate() }),
  });
  expect(oldLogin.status).toBe(401);

  // ...new one does.
  const newLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": IP },
    body: JSON.stringify({ password: "newpass456", code: totp.generate() }),
  });
  expect(newLogin.ok).toBe(true);
  const newCookie = extractCookie(newLogin, "cortex_session")!;

  // Restore — every other test file in this shared-DB fixture (setup.ts)
  // assumes "testpass123" still works after this file runs.
  const restoreRes = await fetch(`${base}/api/auth/password`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: newCookie },
    body: JSON.stringify({ currentPassword: "newpass456", newPassword: "testpass123" }),
  });
  expect(restoreRes.ok).toBe(true);
});

test("rate limiting is per-IP: 6th failed attempt in the window is blocked, other IPs unaffected", async () => {
  for (let i = 0; i < 5; i++) {
    await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.101" },
      body: JSON.stringify({ password: "wrong" }),
    });
  }
  const limited = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.101" },
    body: JSON.stringify({ password: "wrong" }),
  });
  expect(limited.status).toBe(429);

  const otherIp = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.102" },
    body: JSON.stringify({ password: "wrong" }),
  });
  expect(otherIp.status).toBe(401); // wrong password, but NOT rate-limited
});
