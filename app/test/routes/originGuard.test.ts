import { expect, test } from "bun:test";
import { Hono } from "hono";
import { csrfGuard } from "../../src/routes/originGuard.ts";

const app = new Hono().use("/*", csrfGuard).all("/x", (c) => c.text("ok"));
const call = (method: string, headers: Record<string, string> = {}) =>
  app.request("http://cortex.test/x", { method, headers: { host: "cortex.test", ...headers } });

test("reads are never blocked", async () => {
  expect((await call("GET", { "sec-fetch-site": "cross-site" })).status).toBe(200);
});

test("a write from the same origin, or from a client that sends neither header, goes through", async () => {
  expect((await call("POST", { "sec-fetch-site": "same-origin", origin: "http://cortex.test" })).status).toBe(200);
  expect((await call("POST")).status).toBe(200);
  expect((await call("POST", { origin: "http://cortex.test" })).status).toBe(200);
});

test("a write from another page is refused, including a sibling on the same site", async () => {
  expect((await call("POST", { "sec-fetch-site": "same-site", origin: "https://apps.tailnet.ts.net" })).status).toBe(403);
  expect((await call("POST", { "sec-fetch-site": "cross-site", origin: "https://evil.example" })).status).toBe(403);
  expect((await call("POST", { origin: "https://evil.example" })).status).toBe(403);
  expect((await call("DELETE", { origin: "null" })).status).toBe(403);
});

test("the dev web origin may write", async () => {
  expect((await call("POST", { "sec-fetch-site": "same-site", origin: "http://localhost:5173" })).status).toBe(200);
});
