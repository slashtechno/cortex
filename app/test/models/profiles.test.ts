// Profile resolution: an assignment wins, else a small Ollama model is detected from /api/show, else default.
import { afterEach, expect, test } from "bun:test";
import { useFetchStub } from "../helpers/stubFetch.ts";

const { updateConfigOverride, deleteConfigOverrideKey, loadConfig } = await import("../../src/config/load.ts");
const { resolveProfile, setModelProfile, forgetProfileSizes } = await import("../../src/models/profiles.ts");

const stub = useFetchStub();
const ID = "test_profile_provider";
const BASE = "http://ollama.test/api";
const show = (parameter_size: string) => () => new Response(JSON.stringify({ details: { parameter_size }, capabilities: [] }));

afterEach(async () => {
  await deleteConfigOverrideKey("providers", ID);
  forgetProfileSizes(ID);
});

const provider = (extra: object = {}) => updateConfigOverride({ providers: { [ID]: { base_url: BASE, kind: "ollama-local", ...extra } } });

test("a small Ollama model is detected from its size, a large one is not", async () => {
  await provider();
  stub([["/show", show("5.1B")]]);
  expect(await resolveProfile(ID, "tiny")).toMatchObject({ name: "small", source: "detected" });
  stub([["/show", show("158B")]]);
  expect(await resolveProfile(ID, "huge")).toMatchObject({ name: "default", source: "default" });
});

test("an assignment wins over detection, and clearing it returns to detection", async () => {
  await provider();
  stub([["/show", show("5.1B")]]);
  await setModelProfile(ID, "tiny", "default");
  expect(await resolveProfile(ID, "tiny")).toMatchObject({ name: "default", source: "assigned" });
  await setModelProfile(ID, "tiny", null);
  expect((await resolveProfile(ID, "tiny")).source).toBe("detected");
});

test("an assignment naming a profile this version lacks is ignored", async () => {
  await provider({ model_profiles: { m: "retired-profile" } });
  stub([["/show", () => new Response("", { status: 500 })]]);
  expect(await resolveProfile(ID, "m")).toMatchObject({ name: "default", source: "default" });
});

test("a model whose size cannot be read gets the default, and a non-Ollama provider never probes", async () => {
  await updateConfigOverride({ providers: { [ID]: { base_url: "http://llama.test/v1" } } });
  stub([["/show", () => { throw new Error("must not be called"); }]]);
  expect((await resolveProfile(ID, "gguf")).name).toBe("default");
});

test("setting a profile keeps the provider's other fields, and clearing the last one removes the table", async () => {
  await provider({ context_length: 8192, label: "Local" });
  await setModelProfile(ID, "a", "small");
  await setModelProfile(ID, "b", "default");
  await setModelProfile(ID, "a", null);
  let p = (await loadConfig()).providers![ID]!;
  expect(p).toMatchObject({ base_url: BASE, kind: "ollama-local", context_length: 8192, label: "Local", model_profiles: { b: "default" } });
  await setModelProfile(ID, "b", null);
  p = (await loadConfig()).providers![ID]!;
  expect(p.model_profiles).toBeUndefined();
  expect(p.context_length).toBe(8192);
});

test("a model id with a colon, dot or slash round-trips", async () => {
  await provider();
  await setModelProfile(ID, "hf.co/org/model:q4.5", "small");
  expect((await loadConfig()).providers![ID]!.model_profiles).toEqual({ "hf.co/org/model:q4.5": "small" });
});

test("assigning on a provider that does not exist is an error", async () => {
  await expect(setModelProfile("no_such_provider", "m", "small")).rejects.toThrow('No provider "no_such_provider"');
});
