import { expect, test } from "bun:test";
import { withAttached } from "../src/lib/attach.ts";

test("a message names its attached files after the text, and is unchanged without any", () => {
  expect(withAttached("Summarize these", ["a.pdf", "notes (2).md"])).toBe("Summarize these\n\nAttached in the working folder: a.pdf, notes (2).md");
  expect(withAttached("Hello", [])).toBe("Hello");
});
