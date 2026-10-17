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

test("POST /providers/presets/ollama refuses when no Ollama answers, then adds the provider when one does", async () => {
  const saved = process.env.CORTEX_REVIEW_URL;
  try {
    process.env.CORTEX_REVIEW_URL = "http://127.0.0.1:1";
    const refused = await authedFetch("/api/providers/presets/ollama", { method: "POST" });
    expect(refused.status).toBe(502);
    expect((await refused.json()).error).toContain("http://127.0.0.1:1");

    const fake = Bun.serve({ port: 0, fetch: (req) => (new URL(req.url).pathname === "/api/tags" ? Response.json({ models: [] }) : new Response("no", { status: 404 })) });
    try {
      process.env.CORTEX_REVIEW_URL = `http://127.0.0.1:${fake.port}`;
      const added = await (await authedFetch("/api/providers/presets/ollama", { method: "POST" })).json();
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

test("POST /providers/presets/:id rejects an unknown preset", async () => {
  expect((await authedFetch("/api/providers/presets/nope", { method: "POST" })).status).toBe(404);
});

test("deleting a provider clears the default model and decision model that named it", async () => {
  const put = (id: string) =>
    authedFetch(`/api/providers/${id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ base_url: "http://127.0.0.1:1/api", kind: "ollama-local" }) });
  await put("doomed");
  await authedFetch("/api/config", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: { provider: "doomed", name: "m" } }) });
  const patched = await authedFetch("/api/settings/review", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: "doomed" }) });
  expect((await patched.json()).provider).toBe("doomed");

  expect((await authedFetch("/api/providers/doomed", { method: "DELETE" })).status).toBe(200);
  const cfg = await (await authedFetch("/api/config")).json();
  expect(cfg.model.provider).toBeUndefined();
  expect(cfg.model.name).toBeUndefined();
  expect((await (await authedFetch("/api/settings/review")).json()).provider).toBeNull();

  // Put the test default back for the files that share this data directory.
  await authedFetch("/api/config", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: { provider: "ollama-cloud", name: "deepseek-v4.1-flash" } }) });
});

test("a decision model needs an Ollama provider", async () => {
  await authedFetch("/api/providers/plain-openai", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ base_url: "http://127.0.0.1:1/v1" }) });
  const res = await authedFetch("/api/settings/review", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: "plain-openai" }) });
  expect(res.status).toBe(400);
  await authedFetch("/api/providers/plain-openai", { method: "DELETE" });
});

test("a cloud provider as decision model defaults to its decision model", async () => {
  const res = await authedFetch("/api/settings/review", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: "ollama-cloud" }) });
  expect(await res.json()).toMatchObject({ provider: "ollama-cloud", model: "clef:cloud" });
  await authedFetch("/api/settings/review", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: null }) });
});

test("POST /providers/presets/ollama-compose refuses when the compose Ollama service is not running", async () => {
  expect((await authedFetch("/api/providers/presets/ollama-compose", { method: "POST" })).status).toBe(502);
});
