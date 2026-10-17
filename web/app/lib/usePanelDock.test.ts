import { afterEach, expect, test } from "bun:test";
import { readDock } from "./usePanelDock.ts";

const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
const stub = (storage: unknown) => Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
afterEach(() => (original ? Object.defineProperty(globalThis, "localStorage", original) : delete (globalThis as { localStorage?: unknown }).localStorage));

test("defaults to the top band", () => {
  stub({ getItem: () => null });
  expect(readDock()).toBe("top");
});

test("remembers the sidebar", () => {
  stub({ getItem: () => "side" });
  expect(readDock()).toBe("side");
});

test("blocked storage falls back to the top band", () => {
  stub({
    getItem: () => {
      throw new Error("denied");
    },
  });
  expect(readDock()).toBe("top");
});
