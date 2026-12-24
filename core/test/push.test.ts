// Push: notifications come from scheduled runs' replies, new waiting calls and failed runs, carry a tag, are cleared everywhere when settled, and wait out quiet hours.
import { expect, test } from "bun:test";
import type { TaskEvent } from "@cortex/shared";
import { knownPushService, messageFor, runMessage } from "../src/push/index.ts";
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
  await using r = rig([{ text: "", calls: [{ tool: "bash", args: { command: "rm -rf build" } }] }, { text: "done" }], { notifier });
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
    { endpoint: "https://fcm.googleapis.com/fcm/send/1", message: { kind: "show", tag: `action:${t.id}:${id}`, title: "Needs you", body: "Cleanup: bash rm -rf build", url: `/t/${t.id}` } },
  ]);

  // A device subscribed after the notice was shown gets no clear.
  const laptop = await signIn(r);
  await laptop("PUT", "/push", sub(2));
  r.runner.decide(id, "approve");
  await settled(r.store, t.id);
  await flush();
  expect(notifier.sent.slice(1).filter((s) => s.message.tag.startsWith("action:"))).toEqual([
    { endpoint: "https://fcm.googleapis.com/fcm/send/1", message: { kind: "clear", tag: `action:${t.id}:${id}` } },
  ]);
});

test("a scheduled run's reply and a watch's matches notify when their schedule asks, a gone subscription is forgotten, and signing out ends pushes", async () => {
  const notifier = fakeNotifier(new Set(["https://fcm.googleapis.com/fcm/send/9"]));
  await using r = rig([{ text: "Quiet one" }, { text: "**Your** [invoice](https://x.example) is due." }], { notifier });
  const a = await signIn(r);
  await a("PUT", "/push", sub(1));
  const b = await signIn(r);
  await b("PUT", "/push", sub(9));
  for (const [title, notify] of [
    ["Sweep", false],
    ["Bills", true],
  ] as const) {
    const w = r.schedules.create({ title, instruction: "Check.", timing: { kind: "cron", expr: "0 9 * * *" }, notify }, { createdBy: "user" });
    await r.schedules.runNow(w.id);
    await settled(r.store, r.schedules.get(w.id)!.lastTaskId!);
  }
  await flush();
  const run = r.schedules.list().find((w) => w.title === "Bills")!.lastTaskId!;
  expect(notifier.sent.map((s) => [s.endpoint, s.message])).toEqual([
    ["https://fcm.googleapis.com/fcm/send/1", { kind: "show", tag: `run:${run}`, title: "Bills", body: "Your invoice is due.", url: `/t/${run}` }],
    ["https://fcm.googleapis.com/fcm/send/9", { kind: "show", tag: `run:${run}`, title: "Bills", body: "Your invoice is due.", url: `/t/${run}` }],
  ]);
  expect(r.store.pushDevices().map((d) => d.subscription.endpoint)).toEqual(["https://fcm.googleapis.com/fcm/send/1"]);

  // A watch with nothing to do runs no model: its list of matches notifies.
  const w = r.schedules.create({ title: "Inbox", instruction: "", timing: { kind: "every", minutes: 30 }, source: { tool: "web_fetch", args: { url: "https://x.example" } } }, { createdBy: "user" });
  const t = r.store.createTask({ model: "fake", kind: "scheduled", scheduleId: w.id, title: "Inbox · 1 Jan" });
  r.store.append(t.id, "notice", { source: "schedule", ref: w.id, text: "1 new.\n- Rent is due.", schedule: { kind: "watch", instruction: "" } });
  await flush();
  expect(notifier.sent.at(-1)!.message).toEqual({ kind: "show", tag: `run:${t.id}`, title: "Inbox", body: "1 new. Rent is due.", url: `/t/${t.id}` });

  expect((await a("POST", "/auth/logout")).status).toBeLessThan(300);
  expect(r.store.pushDevices()).toEqual([]);
});

test("messages carry the tag a later clear names, and the request asks the push service to replace a pending one", async () => {
  const show = messageFor("t_1", "Inbox", { seq: 4, at: 1, type: "tool.gated", data: { callId: "c", verdict: "stage", by: "mode", reason: "", actionId: "a_1" } });
  const clear = messageFor("t_1", "Inbox", { seq: 5, at: 2, type: "action.settled", data: { actionId: "a_1", callId: "c", decision: "approved", staged: true } });
  expect(show).toMatchObject({ kind: "show", tag: "action:t_1:a_1", title: "Needs you", url: "/t/t_1" });
  expect(clear).toEqual({ kind: "clear", tag: "action:t_1:a_1" });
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

test("only https endpoints on a known push service are stored, and a 410 forgets the subscription and fails the test", async () => {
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

  await using r = rig([]);
  const call = await signIn(r);
  for (const bad of ["http://fcm.googleapis.com/fcm/send/1", "https://169.254.169.254/latest", "https://localhost/push", "https://evil.example/push"]) {
    const res = await call("PUT", "/push", sub(1, bad));
    expect([bad, res.status]).toEqual([bad, 400]);
  }
  expect(r.store.pushDevices()).toEqual([]);
  expect((await call("PUT", "/push", sub(1))).status).toBe(200);

  const seen: RequestInit[] = [];
  const statuses = [410];
  await using r2 = rig([], {
    notifier: webPush({ fetch: (async (_u: string, init: RequestInit) => (seen.push(init), new Response(null, { status: statuses.shift() ?? 201 }))) as unknown as typeof fetch }),
  });
  const c2 = await signIn(r2);
  await c2("PUT", "/push", sub(2));
  // A test that meets a gone subscription says so, so the device does not read as on.
  expect((await c2("POST", "/push/test")).status).toBe(410);
  expect(seen[0]!.redirect).toBe("manual");
  expect(r2.store.pushDevices()).toEqual([]);

  const redirecting = webPush({ fetch: (async () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1/" } })) as unknown as typeof fetch });
  expect(await redirecting.send(sub(3), { kind: "clear", tag: "t" }, await redirecting.generateKeys())).toBe("failed");
});

test("a settled call closes its notification on each device that showed it, never with a clear-only push to Apple", async () => {
  const notifier = fakeNotifier();
  await using r = rig([], { notifier });
  for (const n of [1, 2]) await (await signIn(r))("PUT", "/push", sub(n));
  await (await signIn(r))("PUT", "/push", sub(3, "https://web.push.apple.com/QGx3"));
  const t = r.store.createTask({ model: "fake", title: "Inbox" });
  r.store.append(t.id, "tool.gated", { callId: "c", verdict: "stage", by: "mode", reason: "", actionId: "a_1" });
  await flush();
  expect(notifier.sent).toHaveLength(3);
  r.store.append(t.id, "action.settled", { actionId: "a_1", callId: "c", decision: "approved", staged: true });
  await flush();
  expect(notifier.sent.slice(3).map((s) => s.endpoint)).toEqual(["https://fcm.googleapis.com/fcm/send/1", "https://fcm.googleapis.com/fcm/send/2"]);
});

test("two notifications sent at once are each closed when their call is settled", async () => {
  const notifier = fakeNotifier();
  await using r = rig([], { notifier });
  await (await signIn(r))("PUT", "/push", sub(1));
  const t = r.store.createTask({ model: "fake", title: "Inbox" });
  const ids = ["a_1", "a_2"];
  for (const actionId of ids) r.store.append(t.id, "tool.gated", { callId: actionId, verdict: "stage", by: "mode", reason: "", actionId });
  await flush();
  for (const actionId of ids) r.store.append(t.id, "action.settled", { actionId, callId: actionId, decision: "approved", staged: true });
  await flush();
  expect(notifier.sent.filter((s) => s.message.kind === "clear").map((s) => s.message.tag)).toEqual(ids.map((id) => `action:${t.id}:${id}`));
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

test("a failed run notifies, a finished or stopped one does not, and opening the task closes it", async () => {
  const notifier = fakeNotifier();
  await using r = rig([{ text: "", error: "The model did not answer." }], { notifier });
  const phone = await signIn(r);
  await phone("PUT", "/push", sub(1));
  const t = r.store.createTask({ model: "fake", title: "Notes" });
  r.send(t.id, "go");
  await settled(r.store, t.id);
  await flush();
  expect(notifier.sent.map((s) => s.message)).toEqual([{ kind: "show", tag: `run:${t.id}`, title: "Failed · Notes", body: expect.stringContaining("The model did not answer."), url: `/t/${t.id}` }]);
  r.push.opened(t.id);
  await flush();
  expect(notifier.sent.at(-1)!.message).toEqual({ kind: "clear", tag: `run:${t.id}` });

  const end = (status: "done" | "aborted"): Extract<TaskEvent, { type: "run.finished" }> => ({
    seq: 9,
    at: 1,
    type: "run.finished",
    data: { runId: "r", status, usage: { input: 0, cached: 0, output: 0 } },
  });
  expect(runMessage(t.id, "Notes", end("done"))).toBeNull();
  expect(runMessage(t.id, "Notes", end("aborted"))).toBeNull();
});
