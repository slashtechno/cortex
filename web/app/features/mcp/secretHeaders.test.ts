import { describe, expect, test } from "bun:test";
import { addSecretRow, removeSecretRow, renameSecretHeader, DEFAULT_HEADER } from "./secretHeaders.ts";

describe("secretHeaders", () => {
  test("adding with the default header stores no header entry", () => {
    expect(addSecretRow({}, "", "TOKEN")).toEqual({ secrets: ["TOKEN"], secretHeaders: {} });
    expect(addSecretRow({}, DEFAULT_HEADER, "TOKEN")?.secretHeaders).toEqual({});
  });

  test("adding with a custom header records it and keeps existing rows", () => {
    const s = { secrets: ["A"], secretHeaders: { A: "X-Api-Key" } };
    expect(addSecretRow(s, " X-Other ", " B ")).toEqual({
      secrets: ["A", "B"],
      secretHeaders: { A: "X-Api-Key", B: "X-Other" },
    });
  });

  test("adding an existing secret does not duplicate it", () => {
    expect(addSecretRow({ secrets: ["A"] }, "", "A")?.secrets).toEqual(["A"]);
  });

  test("a blank secret name adds nothing", () => {
    expect(addSecretRow({ secrets: ["A"] }, "X", "  ")).toBeNull();
  });

  test("renaming to a custom header sets it, renaming back to the default clears it", () => {
    const s = { secrets: ["A"], secretHeaders: {} };
    const custom = renameSecretHeader(s, "A", "X-Api-Key");
    expect(custom.secretHeaders).toEqual({ A: "X-Api-Key" });
    expect(renameSecretHeader({ ...s, secretHeaders: custom.secretHeaders }, "A", "  ").secretHeaders).toEqual({});
  });

  test("removing drops the secret and its header, leaving others", () => {
    const s = { secrets: ["A", "B"], secretHeaders: { A: "X-A", B: "X-B" } };
    expect(removeSecretRow(s, "A")).toEqual({ secrets: ["B"], secretHeaders: { B: "X-B" } });
  });

  test("inputs are not mutated", () => {
    const s = { secrets: ["A"], secretHeaders: { A: "X-A" } };
    removeSecretRow(s, "A");
    renameSecretHeader(s, "A", "");
    expect(s).toEqual({ secrets: ["A"], secretHeaders: { A: "X-A" } });
  });
});
