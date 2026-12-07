// Push: notifications come from posts that notify and from new waiting calls, carry a tag, are cleared everywhere when settled, and wait out quiet hours.
import { expect, test } from "bun:test";
import { createPush, knownPushService, messageFor } from "../src/push/index.ts";
import { webPush } from "../src/adapters/webPush/index.ts";
import { fakeNotifier } from "../src/adapters/fake/notify.ts";
import { pendingAction, rig, settled, signIn, waiting } from "./helpers.ts";

const sub = (n: number, endpoint = `https://fcm.googleapis.com/fcm/send/${n}`) => ({
  endpoint,
  keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" },
});
const flush = () => Bun.sleep(20);

test("a waiting call shows a tagged notification on every device, and deciding it clears it on each device that showed it", async () => {
  const notifier = fakeNotifier();
  const r = rig([{ text: "", calls: [{ tool: "bash", args: { command: "rm -rf build" } }] }, { text: "done" }], { notifier });
  const phone = await signIn(r);
  expect((await phone("POST", "/push/test")).status).toBe(409);
  const state = await (await phone("PUT", "/push", sub(1))).json();
  expect(state).toMatchObject({ publicKey: "fake-public-key", subscribed: true });
  const t = r.store.createTask({ model: "fake", title: "Cleanup" });
  r.send(t.id, "clean");
  const v = await waiting(r.store, t.id);
  await flush();
  const id = pendingAction(v);
  expect(notifier.sent).toEqual([
    { endpoint: "https://fcm.googleapis.com/fcm/send/1", message: { kind: "show", tag: `action:${id}`, title: "Waiting for you", body: "Cleanup: bash rm -rf build", url: `/t/${t.id}` } },
  ]);

  // A device subscribed after the notice was shown gets no clear.
  const laptop = await signIn(r);
  await laptop("PUT", "/push", sub(2));
  r.runner.decide(id, "approve");
  await settled(r.store, t.id);
  await flush();
  expect(notifier.sent.slice(1)).toEqual([{ endpoint: "https://fcm.googleapis.com/fcm/send/1", message: { kind: "clear", tag: `action:${id}` } }]);
  r.close();
});

test("posts notify only when asked, a gone subscription is forgotten, and signing a device out ends its pushes", async () => {
  const notifier = fakeNotifier(new Set(["https://fcm.googleapis.com/fcm/send/9"]));
  const r = rig([], { notifier });
  const a = await signIn(r);
  await a("PUT", "/push", sub(1));
  const b = await signIn(r);
  await b("PUT", "/push", sub(9));
  const u = r.store.homeTask().id;
  r.store.append(u, "post", { text: "Quiet one", label: "routine", title: "Sweep", notify: false });
  r.store.append(u, "post", { text: "**Your** [invoice](https://x.example) is due.", label: "watch", title: "Inbox", notify: true });
  await flush();
  expect(notifier.sent.map((s) => [s.endpoint, s.message.kind === "show" && s.message.body])).toEqual([
    ["https://fcm.googleapis.com/fcm/send/1", "Your invoice is due."],
    ["https://fcm.googleapis.com/fcm/send/9", "Your invoice is due."],
  ]);
  expect(r.store.pushDevices().map((d) => d.subscription.endpoint)).toEqual(["https://fcm.googleapis.com/fcm/send/1"]);
  expect((await a("POST", "/auth/logout")).status).toBeLessThan(300);
  expect(r.store.pushDevices()).toEqual([]);
  r.close();
});

test("quiet hours hold notifications, then send one summary; clears are never held", async () => {
  let now = Date.UTC(2026, 11, 7, 23, 0);
  const notifier = fakeNotifier();
  const r = rig([], { notifier, now: () => now });
  const call = await signIn(r);
  await call("PUT", "/push", sub(1));
  expect((await call("PUT", "/settings/quiet", { quiet: { start: "22:00", end: "07:00" }, timeZone: "UTC" })).status).toBe(200);
  expect((await call("PUT", "/settings/quiet", { quiet: { start: "25:00", end: "07:00" } })).status).toBe(400);
  const u = r.store.homeTask().id;
  r.store.append(u, "post", { text: "One", label: "watch", title: "Inbox", notify: true });
  r.store.append(u, "post", { text: "Two", label: "watch", title: "Inbox", notify: true });
  await flush();
  expect(notifier.sent).toEqual([]);
  await r.push.tick();
  expect(notifier.sent).toEqual([]);
  now = Date.UTC(2026, 11, 8, 7, 1);
  await r.push.tick();
  expect(notifier.sent.map((s) => s.message)).toEqual([{ kind: "show", tag: "quiet", title: "While quiet", body: "2 updates", url: "/" }]);
  await r.push.tick();
  expect(notifier.sent).toHaveLength(1);
  r.close();
});

test("messages carry the tag a later clear names, and the request asks the push service to replace a pending one", async () => {
  const show = messageFor("t_1", "Inbox", { seq: 4, at: 1, type: "tool.gated", data: { callId: "c", verdict: "stage", by: "mode", reason: "", actionId: "a_1" } });
  const clear = messageFor("t_1", "Inbox", { seq: 5, at: 2, type: "action.settled", data: { actionId: "a_1", callId: "c", decision: "approved", staged: true } });
  expect(show).toMatchObject({ kind: "show", tag: "action:a_1", title: "Staged for you", url: "/" });
  expect(clear).toEqual({ kind: "clear", tag: "action:a_1" });
  expect(messageFor("t_1", "", { seq: 6, at: 3, type: "tool.gated", data: { callId: "d", verdict: "run", by: "mode", reason: "" } })).toBeNull();

  const seen: { url: string; headers: Headers }[] = [];
  const port = webPush({
    fetch: (async (url: string, init: RequestInit) => (
      seen.push({ url, headers: new Headers(init.headers) }), new Response(null, { status: seen.length === 1 ? 201 : 410 })
    )) as unknown as typeof fetch,
  });
  const keys = await port.generateKeys();
  expect(await port.send(sub(1), show!, keys)).toBe("sent");
  expect(await port.send(sub(1), clear!, keys)).toBe("gone");
  expect(seen[0]!.headers.get("topic")).toBe(seen[1]!.headers.get("topic"));
  expect(seen[0]!.headers.get("topic")).toMatch(/^[\w-]{32}$/);
  expect([seen[0]!.headers.get("urgency"), seen[1]!.headers.get("urgency")]).toEqual(["high", "low"]);
});

test("only https endpoints on a known push service are stored or sent to, through the address guard, and a 410 forgets the subscription", async () => {
  for (const bad of [
    "http://fcm.googleapis.com/fcm/send/1",
    "https://169.254.169.254/latest",
    "https://localhost/push",
    "https://evil.example/push",
    "https://fcm.googleapis.com.evil.example/x",
    "https://push.apple.com.evil.example/x",
    "https://evilpush.apple.com/x",
    "https://user:pw@fcm.googleapis.com/x",
  ])
    expect([bad, knownPushService(bad)]).toEqual([bad, false]);
  for (const good of [
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/x",
    "https://web.push.apple.com/Q",
    "https://wns2-par02p.notify.windows.com/w/?token=x",
  ])
    expect([good, knownPushService(good)]).toEqual([good, true]);

  const blocked = new Set<string>();
  const r = rig([], {
    guard: async (u: string) => {
      if (blocked.has(new URL(u).hostname)) throw new Error(`${new URL(u).hostname} is a private address.`);
      return new URL(u);
    },
  });
  const call = await signIn(r);
  for (const bad of ["http://fcm.googleapis.com/fcm/send/1", "https://169.254.169.254/latest", "https://localhost/push", "https://evil.example/push"]) {
    const res = await call("PUT", "/push", sub(1, bad));
    expect([bad, res.status]).toEqual([bad, 400]);
  }
  expect(r.store.pushDevices()).toEqual([]);
  expect((await call("PUT", "/push", sub(1))).status).toBe(200);
  // DNS that later points the push host somewhere private stops the send.
  blocked.add("fcm.googleapis.com");
  r.store.append(r.store.homeTask().id, "post", { text: "x", label: "watch", title: "W", notify: true });
  await flush();
  expect(r.notifier.sent).toEqual([]);
  r.close();

  const seen: RequestInit[] = [];
  const statuses = [410];
  const r2 = rig([], {
    notifier: webPush({ fetch: (async (_u: string, init: RequestInit) => (seen.push(init), new Response(null, { status: statuses.shift() ?? 201 }))) as unknown as typeof fetch }),
  });
  const c2 = await signIn(r2);
  await c2("PUT", "/push", sub(2));
  r2.store.append(r2.store.homeTask().id, "post", { text: "x", label: "watch", title: "W", notify: true });
  for (let i = 0; i < 100 && r2.store.pushDevices().length; i++) await Bun.sleep(5);
  expect(seen[0]!.redirect).toBe("manual");
  expect(r2.store.pushDevices()).toEqual([]);
  r2.close();

  const redirecting = webPush({ fetch: (async () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1/" } })) as unknown as typeof fetch });
  expect(await redirecting.send(sub(3), { kind: "clear", tag: "t" }, await redirecting.generateKeys())).toBe("failed");
});

test("what quiet hours held survives a restart, since only their start is stored", async () => {
  let now = Date.UTC(2026, 11, 7, 23, 0);
  const notifier = fakeNotifier();
  const r = rig([], { notifier, now: () => now });
  const call = await signIn(r);
  await call("PUT", "/push", sub(1));
  await call("PUT", "/settings/quiet", { quiet: { start: "22:00", end: "07:00" }, timeZone: "UTC" });
  const u = r.store.homeTask().id;
  r.store.append(u, "post", { text: "One", label: "watch", title: "Inbox", notify: true });
  r.store.append(u, "post", { text: "Quiet", label: "watch", title: "Inbox", notify: false });
  await flush();
  expect(r.store.home().quietHeldSince).toBe(now);
  // A fresh instance, as after a restart, sums up from the log.
  now = Date.UTC(2026, 11, 8, 7, 1);
  const fresh = createPush({ store: r.store, vault: r.vault, notifier, guard: async (x) => new URL(x), isQuiet: (at) => r.settings.isQuiet(at), now: () => now });
  await fresh.tick();
  expect(notifier.sent.map((s) => s.message)).toEqual([{ kind: "show", tag: "quiet", title: "While quiet", body: "1 update", url: "/" }]);
  expect(r.store.home().quietHeldSince).toBeNull();
  r.close();
});

test("a post seen on one device closes its notification on the others, never with a clear-only push to Apple", async () => {
  const notifier = fakeNotifier();
  const r = rig([], { notifier });
  const phone = await signIn(r);
  await phone("PUT", "/push", sub(1));
  const laptop = await signIn(r);
  await laptop("PUT", "/push", sub(2));
  const iphone = await signIn(r);
  await iphone("PUT", "/push", sub(3, "https://web.push.apple.com/QGx3"));
  const u = r.store.homeTask().id;
  const e = r.store.append(u, "post", { text: "Due", label: "watch", title: "Inbox", notify: true });
  await flush();
  expect(notifier.sent).toHaveLength(3);
  expect((await laptop("POST", "/home/seen", { seq: e.seq })).status).toBe(204);
  expect(notifier.sent.slice(3)).toEqual([{ endpoint: "https://fcm.googleapis.com/fcm/send/1", message: { kind: "clear", tag: `post:${u}:${e.seq}` } }]);
  r.close();
});

test("a hand-over's notification says what to do and opens the task's browser", () => {
  const m = messageFor(
    "t_1",
    "Flights",
    { seq: 4, at: 1, type: "tool.gated", data: { callId: "c", verdict: "ask", by: "mode", reason: "", actionId: "a_2" } },
    { tool: "browser", args: { action: "handover", reason: "Solve the captcha" } },
  );
  expect(m).toMatchObject({ title: "The browser waits for you", body: "Flights: Solve the captcha", url: "/t/t_1?panel=browser" });
});
