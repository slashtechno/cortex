// Settings, skills, scheduler and vault routes over real HTTP. Assertions scope to records this file creates.
import { afterAll, expect, test } from "bun:test";
import { startAuthedServer } from "../helpers/routeServer.ts";

const { default: app } = await import("../../src/index.ts");
const { proposeSkill } = await import("../../src/skills/propose.ts");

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

  // The shipped default lives only in the base config.toml, not the
  // override — deleting it here should 404, not silently no-op.
  const undeletableRes = await authedFetch("/api/providers/ollama-cloud", { method: "DELETE" });
  expect(undeletableRes.status).toBe(404);

  const deleteRes = await authedFetch("/api/providers/admin-route-test-provider", { method: "DELETE" });
  expect(deleteRes.status).toBe(200);
  providers = (await deleteRes.json()).providers;
  expect(providers.some((p: any) => p.id === "admin-route-test-provider")).toBe(false);
});

test("skills: propose, list, read files, approve", async () => {
  await proposeSkill("admin-route-test-skill", { "index.ts": "export const TOOLS = [];", "SKILL.md": "test" });

  const skills = await (await authedFetch("/api/skills")).json();
  expect(skills.map((s: any) => [s.name, s.status])).toContainEqual(["admin-route-test-skill", "proposed"]);

  const files = await (
    await authedFetch("/api/skills/admin-route-test-skill/files?status=proposed")
  ).json();
  expect(Object.keys(files).sort()).toEqual(["SKILL.md", "index.ts"]);

  const approveRes = await authedFetch("/api/skills/admin-route-test-skill/approve", { method: "POST" });
  expect(approveRes.status).toBe(200);
  expect((await approveRes.json()).approved).toBe(true);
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

test("vault: set a secret, list keys, never leak the value over GET", async () => {
  const setRes = await authedFetch("/api/vault", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key: "TEST_KEY_FROM_ROUTE", value: "some-value" }),
  });
  expect(setRes.status).toBe(200);

  const keysRes = await authedFetch("/api/vault");
  const body = await keysRes.text();
  expect(JSON.parse(body).keys).toContain("TEST_KEY_FROM_ROUTE");
  expect(body).not.toContain("some-value"); // SECURITY: value must never appear in the response

  const deleteRes = await authedFetch("/api/vault/TEST_KEY_FROM_ROUTE", { method: "DELETE" });
  expect(deleteRes.status).toBe(200);
  const afterDelete = await (await authedFetch("/api/vault")).json();
  expect(afterDelete.keys).not.toContain("TEST_KEY_FROM_ROUTE");

  const missingRes = await authedFetch("/api/vault/TEST_KEY_FROM_ROUTE", { method: "DELETE" });
  expect(missingRes.status).toBe(404);
});

test("exec-env: set/list/delete via its own route, and /api/vault never lists an exec_env: key", async () => {
  const setRes = await authedFetch("/api/exec-env", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key: "TEST_EXEC_VAR", value: "some-value" }),
  });
  expect(setRes.status).toBe(200);

  const execKeys = await (await authedFetch("/api/exec-env")).json();
  expect(execKeys.keys).toContain("TEST_EXEC_VAR");

  const vaultKeys = await (await authedFetch("/api/vault")).json();
  expect(vaultKeys.keys).not.toContain("exec_env:TEST_EXEC_VAR");
  expect(vaultKeys.keys).not.toContain("TEST_EXEC_VAR");

  const deleteRes = await authedFetch("/api/exec-env/TEST_EXEC_VAR", { method: "DELETE" });
  expect(deleteRes.status).toBe(200);
  const afterDelete = await (await authedFetch("/api/exec-env")).json();
  expect(afterDelete.keys).not.toContain("TEST_EXEC_VAR");
});
