// Settings, skills, scheduler and vault routes over real HTTP. Assertions scope to records this file creates.
import { afterAll, expect, test } from "bun:test";
import { startAuthedServer } from "../helpers/routeServer.ts";

const { default: app } = await import("../../src/index.ts");

const ctx = await startAuthedServer();
const { base, authedFetch } = ctx;
afterAll(() => ctx.stop());

test("settings: create a session and patch its model", async () => {
  const providers = await (await authedFetch("/api/providers")).json();
  expect(providers.providers.map((p: { id: string }) => p.id)).toContain("ollama-cloud");

  const sessionRes = await authedFetch("/api/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" }),
  });
  const session = await sessionRes.json();
  expect(session.model).toBe("deepseek-v4.1-flash");

  const patched = await (
    await authedFetch(`/api/sessions/${session.id}/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "ministral-3:8b" }),
    })
  ).json();
  expect(patched.model).toBe("ministral-3:8b");
});

test("providers: add, edit, delete via data/config.toml overrides", async () => {
  const putRes = await authedFetch("/api/providers/admin-route-test-provider", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      base_url: "https://example.test/v1",
      label: "Test Provider",
      api_key_secret: "ADMIN_ROUTE_TEST_PROVIDER_KEY",
    }),
  });
  expect(putRes.status).toBe(200);
  let providers = (await putRes.json()).providers;
  expect(providers).toContainEqual({
    id: "admin-route-test-provider",
    base_url: "https://example.test/v1",
    label: "Test Provider",
    api_key_secret: "ADMIN_ROUTE_TEST_PROVIDER_KEY",
    kind: "openai-compatible",
  });

  const editRes = await authedFetch("/api/providers/admin-route-test-provider", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ base_url: "https://example.test/v2", api_key_secret: "ADMIN_ROUTE_TEST_PROVIDER_KEY" }),
  });
  providers = (await editRes.json()).providers;
  expect(providers.find((p: any) => p.id === "admin-route-test-provider").base_url).toBe(
    "https://example.test/v2"
  );

  const badUrlRes = await authedFetch("/api/providers/admin-route-test-provider-2", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ base_url: "not-a-url", api_key_secret: "X" }),
  });
  expect(badUrlRes.status).toBe(400);

  // A server that needs no key names none; the provider stores no secret and does not borrow another's.
  const noKeyRes = await authedFetch("/api/providers/admin-route-test-provider-3", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ base_url: "https://example.test/v3" }),
  });
  expect(noKeyRes.status).toBe(200);
  const keyless = (await noKeyRes.json()).providers.find((p: any) => p.id === "admin-route-test-provider-3");
  expect(keyless.base_url).toBe("https://example.test/v3");
  expect(keyless.api_key_secret).toBeUndefined();
  await authedFetch("/api/providers/admin-route-test-provider-3", { method: "DELETE" });

  const unknownRes = await authedFetch("/api/providers/no-such-provider", { method: "DELETE" });
  expect(unknownRes.status).toBe(404);

  const deleteRes = await authedFetch("/api/providers/admin-route-test-provider", { method: "DELETE" });
  expect(deleteRes.status).toBe(200);
  providers = (await deleteRes.json()).providers;
  expect(providers.some((p: any) => p.id === "admin-route-test-provider")).toBe(false);
});

test("skills: the list reads SKILL.md files from the workspace", async () => {
  const { getBox } = await import("../../src/runtime/index.ts");
  const fs = getBox().fs("/workspace/skills");
  await fs.writeFile("admin-route-test-skill/SKILL.md", "---\nname: admin-route-test-skill\ndescription: Does a test thing\n---\n\n# Test");
  const skills = await (await authedFetch("/api/skills")).json();
  expect(skills).toContainEqual({ name: "admin-route-test-skill", description: "Does a test thing", path: "/workspace/skills/admin-route-test-skill" });
});

test("scheduler: create, list, deactivate, delete a job", async () => {
  const jobRes = await authedFetch("/api/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "admin-route-test-job", cron: "0 9 * * *", goal: "do a thing" }),
  });
  const job = await jobRes.json();
  expect(job.id).toBeTruthy();
  expect(job.status).toBe("approved"); // creating through this form IS the approval

  const jobs = await (await authedFetch("/api/jobs")).json();
  expect(jobs.some((j: any) => j.id === job.id)).toBe(true);

  // An approved job can't be deleted directly — deactivate first.
  const deleteWhileLiveRes = await authedFetch(`/api/jobs/${job.id}`, { method: "DELETE" });
  expect(deleteWhileLiveRes.status).toBe(400);

  const deactivateRes = await authedFetch(`/api/jobs/${job.id}/deactivate`, { method: "POST" });
  expect(deactivateRes.status).toBe(200);

  const deleteRes = await authedFetch(`/api/jobs/${job.id}`, { method: "DELETE" });
  expect(deleteRes.status).toBe(200);
});

test("vault: set a secret, switch it on for commands, never leak the value over GET", async () => {
  const setRes = await authedFetch("/api/vault", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key: "TEST_KEY_FROM_ROUTE", value: "some-value" }),
  });
  expect(setRes.status).toBe(200);

  const body = await (await authedFetch("/api/vault")).text();
  const entry = JSON.parse(body).keys.find((k: { name: string }) => k.name === "TEST_KEY_FROM_ROUTE");
  expect(entry).toEqual({ name: "TEST_KEY_FROM_ROUTE", shell: false, lastUsedAt: null });
  expect(body).not.toContain("some-value"); // SECURITY: value must never appear in the response

  const on = await ctx.json("/vault/TEST_KEY_FROM_ROUTE/shell", "PUT", { enabled: true });
  expect((await on.json()).shell).toBe(true);
  expect((await ctx.json("/vault/NOT_THERE/shell", "PUT", { enabled: true })).status).toBe(404);

  expect((await authedFetch("/api/vault/TEST_KEY_FROM_ROUTE", { method: "DELETE" })).status).toBe(200);
  const afterDelete = await (await authedFetch("/api/vault")).json();
  expect(afterDelete.keys.some((k: { name: string }) => k.name === "TEST_KEY_FROM_ROUTE")).toBe(false);
  expect((await authedFetch("/api/vault/TEST_KEY_FROM_ROUTE", { method: "DELETE" })).status).toBe(404);
});

test("internal vault keys cannot be created through the API", async () => {
  const res = await ctx.json("/vault", "POST", { key: "mcp_oauth_state:x", value: "v" });
  expect(res.status).toBe(400);
});

test("review settings: the default mode and decision model round-trip", async () => {
  expect(await (await authedFetch("/api/settings/review")).json()).toMatchObject({ provider: null, model: null });
  const res = await ctx.json("/settings/review", "PATCH", { defaultMode: "auto", provider: "ollama-cloud", model: "clef:cloud" });
  expect(await res.json()).toMatchObject({ defaultMode: "auto", provider: "ollama-cloud", model: "clef:cloud" });
  await ctx.json("/settings/review", "PATCH", { provider: null });
  await ctx.json("/settings/review", "PATCH", { defaultMode: "strict" });
  expect((await (await authedFetch("/api/settings/review")).json()).defaultMode).toBe("strict");
});
