// The live view's input: points scale to the page, keys carry text only when they type, and the address field fills in https or a search.
import { expect, test } from "bun:test";
import { addressOf, keyMessage, mouseMessage, toPage, wheelMessage } from "../src/lib/browserInput.ts";

const none = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };
const meta = { deviceWidth: 1280, deviceHeight: 720, timestamp: 0 };

test("a point on the shown frame lands on the same spot of the page, kept inside it", () => {
  const rect = { left: 100, top: 50, width: 640, height: 360 };
  expect(toPage(420, 230, rect, meta)).toEqual({ x: 640, y: 360 });
  expect(toPage(0, 9999, rect, meta)).toEqual({ x: 0, y: 720 });
});

test("a press names its button and count; a move names the held button", () => {
  expect(mouseMessage("mousePressed", { x: 1, y: 2 }, { ...none, button: 2, buttons: 2 }, 2)).toMatchObject({ button: "right", clickCount: 2 });
  expect(mouseMessage("mouseMoved", { x: 1, y: 2 }, { ...none, button: 0, buttons: 1 })).toMatchObject({ button: "left", clickCount: 0 });
  expect(wheelMessage({ x: 1, y: 2 }, 0, 120, { ...none, shiftKey: true })).toMatchObject({ eventType: "mouseWheel", deltaY: 120, modifiers: 8 });
});

test("a printable key types its character; Enter types a return; a shortcut types nothing and Command is sent as Control", () => {
  const key = (k: Partial<typeof none> & { key: string; code: string }) => keyMessage("keyDown", { ...none, keyCode: 0, ...k });
  expect(key({ key: "a", code: "KeyA" })).toMatchObject({ text: "a", modifiers: 0 });
  expect(key({ key: "Enter", code: "Enter" })).toMatchObject({ text: "\r" });
  expect(key({ key: "ArrowLeft", code: "ArrowLeft" }).text).toBeUndefined();
  expect(key({ key: "a", code: "KeyA", metaKey: true })).toMatchObject({ modifiers: 2 });
  expect(key({ key: "a", code: "KeyA", metaKey: true }).text).toBeUndefined();
  expect(keyMessage("keyUp", { ...none, key: "a", code: "KeyA", keyCode: 65 }).text).toBeUndefined();
});

test("the address field takes an address, a bare name, or a search", () => {
  expect(addressOf("https://a.test/x")).toBe("https://a.test/x");
  expect(addressOf("example.com/login")).toBe("https://example.com/login");
  expect(addressOf("cheap flights to lisbon")).toBe("https://duckduckgo.com/?q=cheap%20flights%20to%20lisbon");
});
