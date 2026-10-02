import { afterAll, expect, spyOn, test } from "bun:test";

const classifyModule = await import("../../src/classifier/classify.ts");
const calls: { destination: string; payload: string }[] = [];
const spy = spyOn(classifyModule, "classify").mockImplementation(async (destination: string, payload: string) => {
  calls.push({ destination, payload });
  return { flagged: false, reason: "" };
});
afterAll(() => spy.mockRestore());

const { classifyEgress, checkPermission } = await import("../../src/permissions/tiers.ts");

test("classifyEgress passes destination and payload through unchanged when short", async () => {
  await classifyEgress("https://example.com/x", "short body");
  expect(calls.at(-1)).toEqual({ destination: "https://example.com/x", payload: "short body" });
});

test("a long payload keeps both its head and its tail", async () => {
  const payload = `HEAD-${"a".repeat(10_000)}-TAIL-SECRET-EXFIL`;
  await classifyEgress("host", payload);
  const sent = calls.at(-1)!.payload;
  expect(sent.length).toBeLessThan(payload.length);
  expect(sent.startsWith("HEAD-")).toBe(true);
  expect(sent.endsWith("TAIL-SECRET-EXFIL")).toBe(true);
  expect(sent).toContain("chars omitted");
});

test("checkPermission derives the destination from the call args and sends the args as payload", async () => {
  const result = await checkPermission("s", {
    toolName: "send_thing",
    args: { to: "bob@example.com", body: "hi" },
    trust: "egress",
  } as never);
  expect(result.allowed).toBe(true);
  expect(calls.at(-1)!.destination).toBe("bob@example.com");
  expect(JSON.parse(calls.at(-1)!.payload)).toEqual({ to: "bob@example.com", body: "hi" });
});

test("checkPermission never classifies a sandboxed call", async () => {
  const before = calls.length;
  expect((await checkPermission("s", { toolName: "t", args: {}, trust: "sandboxed" } as never)).allowed).toBe(true);
  expect(calls.length).toBe(before);
});
