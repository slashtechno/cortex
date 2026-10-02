// One login lifecycle over real HTTP, run in order: password, TOTP enroll, TOTP login, recovery
// code, remember-me, logout, password change, rate limit. Later tests depend on earlier ones.
import { afterAll, expect, test } from "bun:test";
import { Secret, TOTP } from "otpauth";
import { extractCookie, postLogin, startAuthedServer } from "../helpers/routeServer.ts";

const ctx = await startAuthedServer();
const { base, ip: IP } = ctx;

// TOTP is global to the shared auth store; leaving it enabled would fail every later file's login.
afterAll(async () => {
  const login = await postLogin(base, IP, { password: "testpass123", code: totp.generate() });
  const cookie = extractCookie(login);
  if (cookie) {
    await fetch(`${base}/api/auth/totp/disable`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ password: "testpass123" }),
    });
  }
  ctx.stop();
});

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
  const res = await postLogin(base, IP, { password: "wrong" });
  expect(res.status).toBe(401);
});

test("login with the correct password sets a session cookie", async () => {
  const res = await postLogin(base, IP, { password: "testpass123" });
  expect(res.ok).toBe(true);
  sessionCookie = extractCookie(res)!;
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
  const res = await postLogin(base, IP, { password: "testpass123" });
  expect(res.status).toBe(401);
});

test("login with a live TOTP code succeeds", async () => {
  const res = await postLogin(base, IP, { password: "testpass123", code: totp.generate() });
  expect(res.ok).toBe(true);
});

test("a recovery code works once, then is rejected", async () => {
  const recoveryCode = recoveryCodes[0]!;
  const first = await postLogin(base, IP, { password: "testpass123", code: recoveryCode });
  expect(first.ok).toBe(true);

  const reuse = await postLogin(base, IP, { password: "testpass123", code: recoveryCode });
  expect(reuse.status).toBe(401);
});

test("'remember this browser' skips the TOTP prompt on the next login", async () => {
  const rememberLogin = await postLogin(base, IP, { password: "testpass123", code: totp.generate(), remember: true });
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
  const freshLogin = await postLogin(base, IP, { password: "testpass123", code: totp.generate() });
  const freshCookie = extractCookie(freshLogin)!;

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
  const login = await postLogin(base, IP, { password: "testpass123", code: totp.generate() });
  const cookie = extractCookie(login)!;

  const res = await fetch(`${base}/api/auth/password`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ currentPassword: "wrong", newPassword: "newpass456" }),
  });
  expect(res.status).toBe(400);
});

test("password change with the correct current password takes effect immediately, then is restored", async () => {
  const login = await postLogin(base, IP, { password: "testpass123", code: totp.generate() });
  const cookie = extractCookie(login)!;

  const changeRes = await fetch(`${base}/api/auth/password`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ currentPassword: "testpass123", newPassword: "newpass456" }),
  });
  expect(changeRes.ok).toBe(true);

  // Old password no longer works...
  const oldLogin = await postLogin(base, IP, { password: "testpass123", code: totp.generate() });
  expect(oldLogin.status).toBe(401);

  // ...new one does.
  const newLogin = await postLogin(base, IP, { password: "newpass456", code: totp.generate() });
  expect(newLogin.ok).toBe(true);
  const newCookie = extractCookie(newLogin)!;

  // Restored: every other file logs in with "testpass123".
  const restoreRes = await fetch(`${base}/api/auth/password`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: newCookie },
    body: JSON.stringify({ currentPassword: "newpass456", newPassword: "testpass123" }),
  });
  expect(restoreRes.ok).toBe(true);
});

test("rate limiting is per-IP: 6th failed attempt in the window is blocked, other IPs unaffected", async () => {
  for (let i = 0; i < 5; i++) {
    await postLogin(base, "203.0.113.1", { password: "wrong" });
  }
  const limited = await postLogin(base, "203.0.113.1", { password: "wrong" });
  expect(limited.status).toBe(429);

  const otherIp = await postLogin(base, "203.0.113.2", { password: "wrong" });
  expect(otherIp.status).toBe(401); // wrong password, but NOT rate-limited
});
