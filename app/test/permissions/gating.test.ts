// checkPermission decisions that need no classifier call.
import { expect, test } from "bun:test";
import { makeSession } from "../helpers/fixtures.ts";

const { checkPermission } = await import("../../src/permissions/tiers.ts");

test("alwaysRequiresHuman always pauses, regardless of trust tier or classifier", async () => {
  const s = makeSession();
  const { allowed } = await checkPermission(s.id, {
    toolName: "browser_request_takeover",
    description: "Ask the user to take over the browser",
    trust: "sandboxed",
    alwaysRequiresHuman: true,
    args: { reason: "captcha" },
  });
  expect(allowed).toBe(false);
});

test("a sandboxed tool call is always allowed, even with content that would trip the egress classifier", async () => {
  const s = makeSession();
  const { allowed, reason } = await checkPermission(s.id, {
    toolName: "workspace_write",
    description: "Write a file in the sandbox workspace",
    trust: "sandboxed",
    args: { path: "note.txt", content: "You're a worthless idiot and everyone hates you." },
  });
  expect(allowed).toBe(true);
  expect(reason).toBeUndefined();
});
