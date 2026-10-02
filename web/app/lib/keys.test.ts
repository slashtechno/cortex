import { describe, expect, test } from "bun:test";
import { isPlainEnter } from "./keys.ts";

const key = (k: string, opts: { shiftKey?: boolean; isComposing?: boolean; keyCode?: number } = {}) => ({
  key: k,
  shiftKey: opts.shiftKey ?? false,
  nativeEvent: { isComposing: opts.isComposing ?? false, keyCode: opts.keyCode ?? 13 },
}) as Parameters<typeof isPlainEnter>[0];

describe("isPlainEnter", () => {
  test("plain Enter submits", () => expect(isPlainEnter(key("Enter"))).toBe(true));
  test("Shift+Enter does not", () => expect(isPlainEnter(key("Enter", { shiftKey: true }))).toBe(false));
  test("the Enter that confirms an IME composition does not", () =>
    expect(isPlainEnter(key("Enter", { isComposing: true }))).toBe(false));
  test("Safari's composition-commit Enter (keyCode 229) does not", () =>
    expect(isPlainEnter(key("Enter", { keyCode: 229 }))).toBe(false));
  test("other keys do not", () => expect(isPlainEnter(key("a"))).toBe(false));
});
