// The first-run path over the API: no provider, then a provider, then a default model; keys stay sealed and per-task models fall back.
import { expect, test } from "bun:test";
import { RECOMMENDED_LIMITS } from "@cortex/shared";
import { rig, settled, signIn } from "./helpers.ts";

test("setup reports what is missing until a provider and a default model exist", async () => {
  await using r = rig([{ text: "hello" }], { bare: true, ollamaCandidates: ["http://localhost:11434"] });
  const call = await signIn(r);
  expect(await (await call("GET", "/setup")).json()).toEqual({ providers: 0, defaultModel: null, done: false, ollama: "http://localhost:11434", ollamaUrl: "http://localhost:11434" });
  expect((await call("POST", "/tasks", {})).status).toBe(409);

  expect((await call("POST", "/providers", { kind: "ollama", name: "", url: "http://localhost:11434" })).status).toBe(400);
  expect((await call("POST", "/providers", { kind: "ollama-cloud", name: "Cloud", url: "" })).status).toBe(400);
  expect((await call("POST", "/providers", { kind: "ollama", name: "Here", url: "localhost" })).status).toBe(400);
  expect((await call("POST", "/providers", { kind: "ollama", name: "Here", url: "http://localhost:11434", options: { numCtx: 0 } })).status).toBe(400);
  // A pasted /api suffix is dropped, since the Ollama client adds it.
  const added = await call("POST", "/providers", { kind: "ollama", name: "Here", url: "http://localhost:11434/api/", options: { numCtx: 32768, keepAlive: "15m" } });
  expect(added.status).toBe(201);
  const { provider, models } = await added.json();
  expect(provider).toMatchObject({ kind: "ollama", url: "http://localhost:11434", hasKey: false, options: { numCtx: 32768, keepAlive: "15m" } });
  expect(models).toMatchObject({ providerId: provider.id, models: [{ id: "fake" }] });
  expect(await (await call("GET", "/setup")).json()).toMatchObject({ providers: 1, done: false });

  // Ollama Cloud keeps its key sealed and takes no local options.
  const cloud = (await (await call("POST", "/providers", { kind: "ollama-cloud", name: "Cloud", url: "", apiKey: "oc-key-1", options: { numCtx: 8192 } })).json()).provider;
  expect(cloud).toMatchObject({ kind: "ollama-cloud", url: "https://ollama.com", hasKey: true, options: {} });
  expect(JSON.stringify(await (await call("GET", "/providers")).json())).not.toContain("oc-key-1");
  expect(r.store.db.query<{ api_key: string }, []>("SELECT api_key FROM providers WHERE kind = 'ollama-cloud'").get()!.api_key).not.toContain("oc-key-1");
  // Any provider's model can review.
  const oa = (await (await call("POST", "/providers", { kind: "openai-compatible", name: "Other", url: "https://api.example/v1", apiKey: "k" })).json()).provider;
  expect((await call("PATCH", "/models/choices", { reviewer: { providerId: oa.id, model: "x" } })).status).toBe(200);

  expect((await call("PATCH", "/models/choices", { default: { providerId: provider.id, model: "fake" }, reviewer: { providerId: provider.id, model: "tev1:latest" } })).status).toBe(200);
  expect(await (await call("GET", "/setup")).json()).toMatchObject({ providers: 3, done: true, defaultModel: { providerId: provider.id, model: "fake" } });

  const t = await (await call("POST", "/tasks", {})).json();
  expect(t).toMatchObject({ providerId: provider.id, model: "fake" });
  r.send(t.id, "hi");
  await settled(r.store, t.id);
  expect(r.model.requests[0]!.model).toBe("fake");
});

test("a task's mode changes at any time, with its children's, its model only while idle, and a removed provider falls back to the default", async () => {
  await using r = rig([{ text: "a" }, { text: "b" }]);
  const call = await signIn(r);
  const def = r.models.choices().default!;
  const other = r.models.add({ kind: "ollama", name: "Second", url: "http://second.test" });
  const t = await (await call("POST", "/tasks", { providerId: other.id, model: "big" })).json();
  const child = r.store.createTask({ model: "big", parentId: t.id, kind: "child" });
  expect(await (await call("PATCH", `/tasks/${t.id}`, { mode: "auto" })).json()).toMatchObject({ mode: "auto" });
  expect(r.store.task(child.id)!.mode).toBe("auto");
  expect((await call("PATCH", `/tasks/${t.id}`, { model: "x" })).status).toBe(400);
  expect(await (await call("PATCH", `/tasks/${t.id}`, { title: "  Tea notes " })).json()).toMatchObject({ title: "Tea notes" });
  expect((await call("PATCH", `/tasks/${t.id}`, { title: " " })).status).toBe(400);
  r.send(t.id, "one");
  await settled(r.store, t.id);
  expect(r.model.requests[0]!.model).toBe("big");
  r.models.remove(other.id);
  r.send(t.id, "two");
  await settled(r.store, t.id);
  expect(r.model.requests[1]!.model).toBe(def.model);

  const p = await (await call("POST", "/projects", { name: "Ops" })).json();
  expect(await (await call("PATCH", `/projects/${p.id}`, { mode: "auto" })).json()).toMatchObject({ mode: "auto" });
  expect(await (await call("POST", "/tasks", { projectId: p.id })).json()).toMatchObject({ mode: "auto" });
});

test("a model's listed window wins over the fallback; on an Ollama server it is capped by num_ctx", async () => {
  await using r = rig([]);
  r.model.list = async () => [{ id: "big", contextLength: 200_000 }, { id: "small", contextLength: 4096 }, { id: "plain" }];
  const hosted = r.models.add({ kind: "openai-compatible", name: "Router", url: "https://router.example/v1", apiKey: "k" });
  expect(await r.models.contextWindow({ providerId: hosted.id, model: "big" })).toBe(200_000);
  expect(await r.models.contextWindow({ providerId: hosted.id, model: "plain" })).toBe(RECOMMENDED_LIMITS.hostedWindow);
  r.settings.update({ hostedWindow: 64_000 });
  expect(await r.models.contextWindow({ providerId: hosted.id, model: "plain" })).toBe(64_000);
  const local = r.models.add({ kind: "ollama", name: "Local", url: "http://localhost:11434", options: { numCtx: 8192 } });
  expect(await r.models.contextWindow({ providerId: local.id, model: "big" })).toBe(8192);
  expect(await r.models.contextWindow({ providerId: local.id, model: "small" })).toBe(4096);

  // No window set: the window the server loaded the model with, else the fallback (not loaded, or the server fails).
  const auto = r.models.add({ kind: "ollama", name: "Auto", url: "http://localhost:11435" });
  r.model.loadedWindow = async (m) => (m === "big" ? 8192 : undefined);
  expect(await r.models.contextWindow({ providerId: auto.id, model: "big" })).toBe(8192);
  expect(await r.models.contextWindow({ providerId: auto.id, model: "plain" })).toBe(64_000);
  r.model.loadedWindow = async () => {
    throw new Error("down");
  };
  expect(await r.models.contextWindow({ providerId: auto.id, model: "big" })).toBe(64_000);
});
