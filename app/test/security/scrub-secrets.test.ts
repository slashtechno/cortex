import { afterAll, beforeAll, expect, test } from "bun:test";

const { setVaultSecret, deleteVaultSecret } = await import("../../src/vault/vault.ts");
const { scrubText, scrubValue } = await import("../../src/security/scrubSecrets.ts");
const { createSession } = await import("../../src/db/sessions.ts");
const { appendEvent, getSnapshot } = await import("../../src/db/events.ts");
const { getSecretUsageEvents } = await import("../../src/db/events.ts");
const { getSecret } = await import("../../src/skills/getSecret.ts");
const { skillContext } = await import("../../src/skills/context.ts");
const { runWithSession } = await import("../../src/run/context.ts");

const SECRET = "scrub-test-secret-value-9f2c";
const SHORT = "ab12";

beforeAll(async () => {
  await setVaultSecret("SCRUB_TEST_KEY", SECRET);
  await setVaultSecret("SCRUB_SHORT_KEY", SHORT);
});
afterAll(async () => {
  await deleteVaultSecret("SCRUB_TEST_KEY");
  await deleteVaultSecret("SCRUB_SHORT_KEY");
});

test("scrubText redacts the raw, base64 and URL-encoded forms of a secret", () => {
  const b64 = Buffer.from(SECRET).toString("base64");
  const url = encodeURIComponent(`${SECRET} with spaces`);
  const { text, leakedNames } = scrubText(`raw ${SECRET} b64 ${b64} url ${url} twice ${SECRET}`);
  expect(text).not.toContain(SECRET);
  expect(text).not.toContain(b64);
  expect(text).toContain("[REDACTED:SCRUB_TEST_KEY]");
  expect(leakedNames).toEqual(["SCRUB_TEST_KEY"]);
});

test("scrubText leaves text alone when it holds no secret, and ignores values under six characters", () => {
  const input = `nothing here, though ab12 appears and so does ${Buffer.from(SHORT).toString("base64")}`;
  const { text, leakedNames } = scrubText(input);
  expect(text).toBe(input);
  expect(leakedNames).toEqual([]);
});

test("scrubText treats a '$&' in a secret name or surrounding text literally", () => {
  const { text } = scrubText(`price $& ${SECRET} $1`);
  expect(text).toBe("price $& [REDACTED:SCRUB_TEST_KEY] $1");
});

test("scrubValue walks nested objects and arrays and keeps non-strings", () => {
  const { value, leakedNames } = scrubValue({ a: [SECRET, 3, { b: `x ${SECRET}` }], c: null, d: true });
  expect(value).toEqual({ a: ["[REDACTED:SCRUB_TEST_KEY]", 3, { b: "x [REDACTED:SCRUB_TEST_KEY]" }], c: null, d: true });
  expect(leakedNames).toEqual(["SCRUB_TEST_KEY"]);
});

test("appendEvent redacts a tool result before it is stored and records which key leaked", () => {
  const session = createSession({ provider: "ollama-cloud", model: "m" });
  appendEvent(session.id, { type: "tool.result", callId: "c1", result: { body: `token=${SECRET}` }, isError: false });
  appendEvent(session.id, { type: "assistant.message", text: `the key is ${SECRET}` });
  const events = getSnapshot(session.id);
  expect(JSON.stringify(events)).not.toContain(SECRET);
  const types = events.map((e) => e.payload.type);
  expect(types.filter((t) => t === "secret.leak_blocked")).toHaveLength(2);
  const leak = events.find((e) => e.payload.type === "secret.leak_blocked")!.payload as { names: string[] };
  expect(leak.names).toEqual(["SCRUB_TEST_KEY"]);
});

test("getSecret appends a secret.used event naming the key and skill, never the value", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "m" });
  const value = await runWithSession(session.id, () =>
    skillContext.run({ name: "scrub-skill", requiredSecrets: ["SCRUB_TEST_KEY"], optionalSecrets: [] }, () =>
      getSecret("SCRUB_TEST_KEY")
    )
  );
  expect(value).toBe(SECRET);
  const used = getSnapshot(session.id).filter((e) => e.payload.type === "secret.used");
  expect(used).toHaveLength(1);
  expect(used[0]!.payload).toEqual({ type: "secret.used", name: "SCRUB_TEST_KEY", skill: "scrub-skill" });
  expect(JSON.stringify(used)).not.toContain(SECRET);
  const usage = getSecretUsageEvents("SCRUB_TEST_KEY");
  expect(usage.some((u) => u.sessionId === session.id && u.skill === "scrub-skill")).toBe(true);
  expect(getSecretUsageEvents("NOT_A_KEY")).toEqual([]);
});
