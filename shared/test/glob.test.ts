import { expect, test } from "bun:test";
import { clip, ruleTakesPattern } from "../src/index.ts";

test("a rule takes a command pattern only when its tool names bash", () => {
  expect(ruleTakesPattern("bash")).toBe(true);
  expect(ruleTakesPattern("*")).toBe(true);
  expect(ruleTakesPattern("ba*")).toBe(true);
  expect(ruleTakesPattern("mcp__x__*")).toBe(false);
});

test("a clipped text is at most its length and never splits an emoji", () => {
  expect(clip("short", 10)).toBe("short");
  expect(clip("abcdefghij", 5)).toBe("abcd…");
  expect(clip("ab😀cd", 4)).toBe("ab😀…");
  expect(clip(`${"😀".repeat(3)}${"x".repeat(100)}`, 3)).toBe("😀😀…");
  expect(clip("😀😀😀", 3)).toBe("😀😀😀");
});
