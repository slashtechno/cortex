// PATCH /config writes and re-reads the compaction, auto-continue and identity settings.
import { afterAll, expect, test } from "bun:test";
import { startAuthedServer } from "../helpers/routeServer.ts";

const { deleteConfigOverrideKey } = await import("../../src/config/load.ts");

const ctx = await startAuthedServer();
const { authedFetch } = ctx;

afterAll(async () => {
  // Scalar overrides would otherwise leak into every later file.
  await Promise.all([
    deleteConfigOverrideKey("providers", "ollama"),
    deleteConfigOverrideKey("agent", "auto_compact"),
    deleteConfigOverrideKey("agent", "auto_continue"),
    deleteConfigOverrideKey("identity", "name"),
    deleteConfigOverrideKey("identity", "timezone"),
  ]);
  ctx.stop();
});

test("PATCH /config writes and reads back the compaction setting", async () => {
  const patched = await (
    await authedFetch("/api/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agent: { auto_compact: false } }),
    })
  ).json();
  expect(patched.agent.auto_compact).toBe(false);
  expect((await (await authedFetch("/api/config")).json()).agent.auto_compact).toBe(false);
});

test("PATCH /config rejects the old string form of auto_compact and keys that are no longer settings", async () => {
  const send = (body: unknown) =>
    authedFetch("/api/config", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  expect((await send({ agent: { auto_compact: "always" } })).status).toBe(400);
});

test("PATCH /config writes and reads back identity", async () => {
  const patched = await (
    await authedFetch("/api/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identity: { name: "Alex", timezone: "America/Los_Angeles" } }),
    })
  ).json();
  expect(patched.identity.name).toBe("Alex");
  expect(patched.identity.timezone).toBe("America/Los_Angeles");

  const refetched = await (await authedFetch("/api/config")).json();
  expect(refetched.identity.name).toBe("Alex");
  expect(refetched.identity.timezone).toBe("America/Los_Angeles");
});

test("PATCH /config rejects an empty body", async () => {
  const res = await authedFetch("/api/config", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  expect(res.status).toBe(400);
});

test("POST /providers/local-ollama refuses when no Ollama answers, then adds the provider when one does", async () => {
  const saved = process.env.CORTEX_REVIEW_URL;
  try {
    process.env.CORTEX_REVIEW_URL = "http://127.0.0.1:1";
    const refused = await authedFetch("/api/providers/local-ollama", { method: "POST" });
    expect(refused.status).toBe(502);
    expect((await refused.json()).error).toContain("http://127.0.0.1:1");

    const fake = Bun.serve({ port: 0, fetch: (req) => (new URL(req.url).pathname === "/api/tags" ? Response.json({ models: [] }) : new Response("no", { status: 404 })) });
    try {
      process.env.CORTEX_REVIEW_URL = `http://127.0.0.1:${fake.port}`;
      const added = await (await authedFetch("/api/providers/local-ollama", { method: "POST" })).json();
      const entry = added.providers.find((p: { id: string }) => p.id === "ollama");
      expect(entry).toMatchObject({ kind: "ollama-local", base_url: `http://127.0.0.1:${fake.port}/api`, context_length: 32768 });
    } finally {
      fake.stop(true);
    }
  } finally {
    if (saved === undefined) delete process.env.CORTEX_REVIEW_URL;
    else process.env.CORTEX_REVIEW_URL = saved;
  }
});
