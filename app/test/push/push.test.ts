// Web Push: key persistence, subscription storage, and delivery including dropping dead endpoints.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { db } from "../../src/db/client.ts";
import { sendPush } from "../../src/push/send.ts";
import { listSubscriptions, removeSubscription, saveSubscription } from "../../src/push/store.ts";
import { getVapid } from "../../src/push/vapid.ts";
import { useFetchStub } from "../helpers/stubFetch.ts";

const stub = useFetchStub();
const sub = (host: string) => ({
  endpoint: `https://${host}.test/push/1`,
  keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" },
});

const clear = () => db.query("DELETE FROM push_subscriptions").run();
beforeEach(clear);
afterAll(clear); // the database is shared with other test files

test("the VAPID public key is an uncompressed P-256 point and stays the same", async () => {
  const a = await getVapid();
  expect(Buffer.from(a.publicKey, "base64url")).toHaveLength(65);
  expect((await getVapid()).publicKey).toBe(a.publicKey);
});

test("subscriptions are stored once per endpoint and can be removed", () => {
  saveSubscription(sub("a"));
  saveSubscription(sub("a"));
  expect(listSubscriptions()).toHaveLength(1);
  removeSubscription(sub("a").endpoint);
  expect(listSubscriptions()).toEqual([]);
});

test("a push goes to every subscription, and a gone endpoint is forgotten", async () => {
  saveSubscription(sub("ok"));
  saveSubscription(sub("gone"));
  const seen: string[] = [];
  stub([
    ["https://ok.test/push/1", (url) => (seen.push(url), new Response(null, { status: 201 }))],
    ["https://gone.test/push/1", (url) => (seen.push(url), new Response(null, { status: 410 }))],
  ]);
  await sendPush({ title: "T", body: "B", url: "/inbox" });
  expect(seen.sort()).toEqual(["https://gone.test/push/1", "https://ok.test/push/1"]);
  expect(listSubscriptions().map((s) => s.endpoint)).toEqual(["https://ok.test/push/1"]);
});
