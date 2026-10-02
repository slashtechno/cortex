// Pure: browser/snapshotCompact.ts — browser_read's wrapper-node removal.
import { expect, test } from "bun:test";
import { compactSnapshot } from "../../src/browser/snapshotCompact.ts";

test("bare generic wrappers are removed and children re-indented", () => {
  const input = [
    "- generic",
    "  - generic",
    "    - link \"Home\" [ref=e1]",
    "      - StaticText \"Home\"",
    "  - button \"Go\" [ref=e2]",
    "- navigation \"Main\" [ref=e3]",
    "  - generic",
    "    - StaticText \"$80\"",
  ].join("\n");
  expect(compactSnapshot(input)).toBe(
    [
      "- link \"Home\" [ref=e1]",
      "  - StaticText \"Home\"",
      "- button \"Go\" [ref=e2]",
      "- navigation \"Main\" [ref=e3]",
      "  - StaticText \"$80\"",
    ].join("\n")
  );
});

test("a generic with a name or ref is kept", () => {
  const input = "- generic \"Price panel\" [ref=e9]\n  - StaticText \"$25\"";
  expect(compactSnapshot(input)).toBe(input);
});
