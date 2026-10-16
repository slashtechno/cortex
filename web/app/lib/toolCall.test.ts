import { expect, test } from "bun:test";
import { callLabel } from "./toolCall.ts";

test("a shell command stands alone, and any other call is named by its tool", () => {
  expect(callLabel("bash", { command: "ls -la\npwd" })).toBe("ls -la");
  expect(callLabel("mcp__exa__web_search_exa", { query: "pi" })).toBe("mcp__exa__web_search_exa pi");
  expect(callLabel("list_apps", {})).toBe("list_apps");
});
