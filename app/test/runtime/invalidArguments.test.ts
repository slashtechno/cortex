// A malformed call gets a readable list of problems plus the tool's own hint, not a raw schema dump.
import { expect, test } from "bun:test";
import { invalidArguments } from "../../src/runtime/piDurable/tools.ts";
import { connectionCallTool } from "../../src/runtime/tools/connections.ts";

test("connection_call's hint points at connection_search and the args field", () => {
  const parsed = connectionCallTool.schema.safeParse({ query: "raspberry pi" });
  expect(parsed.success).toBe(false);
  if (parsed.success) return;
  const message = invalidArguments(connectionCallTool, parsed.error);
  expect(message).toContain("server");
  expect(message).toContain("connection_search");
  expect(message).not.toContain('"code"');
});
