// notify(): one POST to [notifications].url in the configured format, and never an error for the caller.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { useFetchStub } from "../helpers/stubFetch.ts";

const { updateConfigOverride, deleteConfigOverrideKey } = await import("../../src/config/load.ts");
const { notify } = await import("../../src/notifications/notify.ts");

const stub = useFetchStub();
const URL_ = "http://ntfy.test/cortex";
let seen: { url: string; init?: RequestInit }[] = [];

beforeEach(() => {
  seen = [];
  stub([[URL_, (url, init) => (seen.push({ url, init }), new Response("ok"))]]);
});
afterEach(async () => {
  await deleteConfigOverrideKey("notifications", "url");
  await deleteConfigOverrideKey("notifications", "format");
});

test("text format posts the message with ntfy-style headers and a link back to the chat", async () => {
  await updateConfigOverride({ notifications: { url: URL_, format: "text" } });
  await notify({ title: "Approval needed", message: "http_request is waiting", sessionId: "abc" });
  expect(seen).toHaveLength(1);
  expect(seen[0]!.init?.body).toBe("http_request is waiting");
  const headers = seen[0]!.init?.headers as Record<string, string>;
  expect(headers.Title).toBe("Approval needed");
  expect(headers.Click).toBe("http://cortex.test/?session=abc"); // CORTEX_PUBLIC_URL from the test setup
});

test("json format posts title, message and url", async () => {
  await updateConfigOverride({ notifications: { url: URL_, format: "json" } });
  await notify({ title: "T", message: "M", sessionId: "s1" });
  expect(JSON.parse(String(seen[0]!.init?.body))).toEqual({ title: "T", message: "M", url: "http://cortex.test/?session=s1" });
});

test("an empty or missing url sends nothing", async () => {
  await updateConfigOverride({ notifications: { url: "" } });
  await notify({ title: "T", message: "M" });
  expect(seen).toHaveLength(0);
});

test("a long message is clipped", async () => {
  await updateConfigOverride({ notifications: { url: URL_ } });
  await notify({ title: "T", message: "x".repeat(1000) });
  expect(String(seen[0]!.init?.body).length).toBe(300);
});

test("an unreachable or failing endpoint never throws", async () => {
  await updateConfigOverride({ notifications: { url: URL_ } });
  stub([[URL_, () => new Response("nope", { status: 500 })]]);
  await expect(notify({ title: "T", message: "M" })).resolves.toBeUndefined();
  stub([[URL_, () => Promise.reject(new TypeError("offline"))]]);
  await expect(notify({ title: "T", message: "M" })).resolves.toBeUndefined();
});
