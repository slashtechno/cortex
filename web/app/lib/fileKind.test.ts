import { expect, test } from "bun:test";
import { fileKind } from "./fileKind.ts";

test("a file is classified by its extension, ignoring case", () => {
  expect(fileKind("a.PNG")).toBe("image");
  expect(fileKind("notes.md")).toBe("markdown");
  expect(fileKind("logo.svg")).toBe("svg");
  expect(fileKind("main.ts")).toBe("source");
  expect(fileKind("a.bin")).toBe("none");
  expect(fileKind("README")).toBe("none");
});
