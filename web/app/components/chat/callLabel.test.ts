import { expect, test } from "bun:test";
import { callLabel } from "./Transcript.tsx";

test("a shell command stands alone, and any other call is named by its tool", () => {
  expect(callLabel("bash", { command: "ls -la\npwd" })).toBe("ls -la");
  expect(callLabel("exa", { tool: "web_search_exa", args: { query: "pi" } })).toBe("exa web_search_exa");
  expect(callLabel("list_apps", {})).toBe("list_apps");
});
