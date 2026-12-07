import { expect, test } from "bun:test";
import { splitAttached, withAttached } from "../src/lib/attach.ts";

test("a message names its attached files after the text, and is unchanged without any", () => {
  expect(withAttached("Summarize these", ["a.pdf", "notes (2).md"])).toBe("Summarize these\n\nAttached in the working folder: a.pdf, notes (2).md");
  expect(withAttached("Hello", [])).toBe("Hello");
});

test("a shown message splits back into its text and attached names", () => {
  expect(splitAttached(withAttached("Summarize these", ["a.pdf", "notes (2).md"]))).toEqual({ text: "Summarize these", names: ["a.pdf", "notes (2).md"] });
  expect(splitAttached(withAttached("", ["a.pdf"]))).toEqual({ text: "", names: ["a.pdf"] });
  expect(splitAttached("Hello")).toEqual({ text: "Hello", names: [] });
  // Only a trailing list counts; the sentence quoted mid-message stays text.
  expect(splitAttached("x\n\nAttached in the working folder: a.pdf\nmore")).toEqual({ text: "x\n\nAttached in the working folder: a.pdf\nmore", names: [] });
});
