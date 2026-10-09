import { expect, test } from "bun:test";
import { actionForKey } from "./shortcuts.ts";

const open = { dialogOpen: false };

test("plain keys map to actions", () => {
  expect(actionForKey({ key: "n" }, open)).toBe("newChat");
  expect(actionForKey({ key: "?" }, open)).toBe("help");
  expect(actionForKey({ key: "]" }, open)).toBe("nextChat");
  expect(actionForKey({ key: "x" }, open)).toBeNull();
});

test("nothing fires while typing in a field", () => {
  expect(actionForKey({ key: "n", target: { tagName: "TEXTAREA" } }, open)).toBeNull();
  expect(actionForKey({ key: "s", target: { tagName: "input" } }, open)).toBeNull();
  expect(actionForKey({ key: "s", target: { tagName: "DIV", isContentEditable: true } }, open)).toBeNull();
  expect(actionForKey({ key: "s", target: { tagName: "BUTTON" } }, open)).toBe("stop");
});

test("shortcuts pause while a dialog is open", () => {
  expect(actionForKey({ key: "n" }, { dialogOpen: true })).toBeNull();
});

test("a modifier key means the browser's own shortcut", () => {
  expect(actionForKey({ key: "n", metaKey: true }, open)).toBeNull();
  expect(actionForKey({ key: "m", ctrlKey: true }, open)).toBeNull();
  expect(actionForKey({ key: "s", altKey: true }, open)).toBeNull();
});
