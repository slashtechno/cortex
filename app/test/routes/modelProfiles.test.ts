// Model profile routes: assign and clear per model, flag assignments for models the server dropped, survive a provider edit, go with the provider.
import { afterAll, expect, test } from "bun:test";
import { startAuthedServer } from "../helpers/routeServer.ts";
import { useFetchStub } from "../helpers/stubFetch.ts";

const ctx = await startAuthedServer();
const { invalidateModelListCache } = await import("../../src/models/discovery.ts");
const { deleteConfigOverrideKey, loadConfig } = await import("../../src/config/load.ts");
const stub = useFetchStub();
const ID = "route-profile-provider";
const BASE = "http://ollama.route.test/api";

afterAll(async () => {
  await deleteConfigOverrideKey("providers", ID);
  ctx.stop();
});

const json = (method: string, path: string, body: unknown) => ctx.authedFetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const ok = (body: unknown) => new Response(JSON.stringify(body));
// Only requests to the fake Ollama are intercepted; the test server's own calls pass through.
const fakeOllama = (tags: string[]) => {
  invalidateModelListCache(ID);
  stub([
    ["models.dev", () => ok({})],
    [`${BASE}/tags`, () => ok({ models: tags.map((name) => ({ name })) })],
    [`${BASE}/ps`, () => ok({ models: [] })],
    [`${BASE}/show`, () => ok({ details: { parameter_size: "5.1B" }, capabilities: [] })],
  ]);
};

test("assign, list with the effective profile, clear", async () => {
  fakeOllama(["tiny"]);
  await json("PUT", `/api/providers/${ID}`, { base_url: BASE, kind: "ollama-local" });
  expect((await json("PUT", `/api/providers/${ID}/model-profile`, { model: "tiny", profile: "default" })).status).toBe(200);
  let listed = await (await ctx.authedFetch(`/api/providers/${ID}/models`)).json();
  expect(listed.models[0]).toMatchObject({ id: "tiny", profile: { assigned: "default", effective: "default", source: "assigned" } });
  await json("PUT", `/api/providers/${ID}/model-profile`, { model: "tiny", profile: null });
  listed = await (await ctx.authedFetch(`/api/providers/${ID}/models`)).json();
  expect(listed.models[0].profile).toEqual({ assigned: null, effective: "small", source: "detected" });
});

test("an unknown profile name and an unknown provider are rejected", async () => {
  expect((await json("PUT", `/api/providers/${ID}/model-profile`, { model: "tiny", profile: "huge" })).status).toBe(400);
  expect((await json("PUT", "/api/providers/nope/model-profile", { model: "m", profile: "small" })).status).toBe(404);
});

test("an assignment for a model the server no longer lists is flagged, not dropped", async () => {
  fakeOllama(["kept"]);
  await json("PUT", `/api/providers/${ID}/model-profile`, { model: "gone", profile: "small" });
  const listed = await (await ctx.authedFetch(`/api/providers/${ID}/models`)).json();
  expect(listed.staleProfiles).toEqual([{ model: "gone", profile: "small" }]);
  expect((await loadConfig()).providers![ID]!.model_profiles).toEqual({ gone: "small" });
});

test("an unreachable server flags nothing", async () => {
  fakeOllama([]);
  const listed = await (await ctx.authedFetch(`/api/providers/${ID}/models`)).json();
  expect(listed.staleProfiles).toEqual([]);
});

test("editing the provider keeps its profile assignments", async () => {
  await json("PUT", `/api/providers/${ID}`, { base_url: BASE, kind: "ollama-local", context_length: 16384 });
  expect((await loadConfig()).providers![ID]).toMatchObject({ context_length: 16384, model_profiles: { gone: "small" } });
});

test("deleting the provider deletes its assignments", async () => {
  expect((await ctx.authedFetch(`/api/providers/${ID}`, { method: "DELETE" })).status).toBe(200);
  expect((await loadConfig()).providers?.[ID]).toBeUndefined();
});
