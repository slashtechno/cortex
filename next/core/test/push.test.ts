// Push: notifications come from posts that notify and from new waiting calls, carry a tag, are cleared everywhere when settled, and wait out quiet hours.
import { expect, test } from "bun:test";
import { messageFor } from "../src/push/index.ts";
import { webPush } from "../src/adapters/webPush/index.ts";
import { fakeNotifier } from "../src/adapters/fake/notify.ts";
import { pendingAction, rig, settled, signIn, waiting } from "./helpers.ts";

const sub = (n: number) => ({ endpoint: `https://push.example/${n}`, keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" } });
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
  expect(notifier.sent).toEqual([{ endpoint: "https://push.example/1", message: { kind: "show", tag: `action:${id}`, title: "Waiting for you", body: "Cleanup: bash rm -rf build", url: `/t/${t.id}` } }]);

  // A device subscribed after the notice was shown gets no clear.
  const laptop = await signIn(r);
  await laptop("PUT", "/push", sub(2));
  r.runner.decide(id, "approve");
  await settled(r.store, t.id);
  await flush();
  expect(notifier.sent.slice(1)).toEqual([{ endpoint: "https://push.example/1", message: { kind: "clear", tag: `action:${id}` } }]);
  r.close();
});

test("posts notify only when asked, a gone subscription is forgotten, and signing a device out ends its pushes", async () => {
  const notifier = fakeNotifier(new Set(["https://push.example/9"]));
  const r = rig([], { notifier });
  const a = await signIn(r);
  await a("PUT", "/push", sub(1));
  const b = await signIn(r);
  await b("PUT", "/push", sub(9));
  const u = r.store.updatesTask().id;
  r.store.append(u, "post", { text: "Quiet one", label: "routine", title: "Sweep", notify: false });
  r.store.append(u, "post", { text: "**Your** [invoice](https://x.example) is due.", label: "watch", title: "Inbox", notify: true });
  await flush();
  expect(notifier.sent.map((s) => [s.endpoint, s.message.kind === "show" && s.message.body])).toEqual([
    ["https://push.example/1", "Your invoice is due."],
    ["https://push.example/9", "Your invoice is due."],
  ]);
  expect(r.store.pushDevices().map((d) => d.subscription.endpoint)).toEqual(["https://push.example/1"]);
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
  const u = r.store.updatesTask().id;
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
  const port = webPush({ fetch: (async (url: string, init: RequestInit) => (seen.push({ url, headers: new Headers(init.headers) }), new Response(null, { status: seen.length === 1 ? 201 : 410 }))) as unknown as typeof fetch });
  const keys = await port.generateKeys();
  expect(await port.send(sub(1), show!, keys)).toBe("sent");
  expect(await port.send(sub(1), clear!, keys)).toBe("gone");
  expect(seen[0]!.headers.get("topic")).toBe(seen[1]!.headers.get("topic"));
  expect(seen[0]!.headers.get("topic")).toMatch(/^[\w-]{32}$/);
  expect([seen[0]!.headers.get("urgency"), seen[1]!.headers.get("urgency")]).toEqual(["high", "low"]);
});
