// Stored values: the fallback for missing or bad data, components and tabs in step, memory when storage throws, and the composer's draft.
import { beforeAll, expect, test } from "bun:test";
import * as React from "react";
import { QueryClient } from "@tanstack/react-query";
import { useDom } from "./dom.ts";

const rtl = useDom();
let stored: typeof import("../src/lib/stored.ts");
let Composer: typeof import("../src/components/Composer.tsx").Composer;

beforeAll(async () => {
  stored = await import("../src/lib/stored.ts");
  ({ Composer } = await import("../src/components/Composer.tsx"));
});

test("a missing or malformed value reads as the fallback, and the fallback is not stored", () => {
  const { STORED, readStored, writeStored } = stored;
  expect(readStored(STORED.filesOpen)).toEqual([]);
  sessionStorage.setItem(STORED.filesOpen.name, "{not json");
  expect(readStored(STORED.filesOpen)).toEqual([]);
  sessionStorage.setItem(STORED.filesOpen.name, JSON.stringify([1, 2]));
  expect(readStored(STORED.filesOpen)).toEqual([]);
  writeStored(STORED.filesOpen, ["projects/home"]);
  expect(sessionStorage.getItem(STORED.filesOpen.name)).toBe('["projects/home"]');
  // The same object while the stored text is the same, so React sees no change.
  expect(readStored(STORED.filesOpen)).toBe(readStored(STORED.filesOpen));
  writeStored(STORED.filesOpen, []);
  expect(sessionStorage.getItem(STORED.filesOpen.name)).toBeNull();
});

test("two components on one key stay in step, and a device-wide key follows another tab", () => {
  const { STORED, useStored } = stored;
  const Toggle = ({ name }: { name: string }) => {
    const [on, setOn] = useStored(STORED.hideSteps);
    return React.createElement("button", { type: "button", "aria-label": name, "aria-pressed": on, onClick: () => setOn(!on) });
  };
  const view = rtl.render(React.createElement(React.Fragment, null, React.createElement(Toggle, { name: "a" }), React.createElement(Toggle, { name: "b" })));
  const pressed = () => ["a", "b"].map((n) => view.getByLabelText(n).getAttribute("aria-pressed"));
  expect(pressed()).toEqual(["false", "false"]);
  rtl.act(() => rtl.fireEvent.click(view.getByLabelText("a")));
  expect(pressed()).toEqual(["true", "true"]);
  expect(localStorage.getItem(STORED.hideSteps.name)).toBe("true");

  // Another tab turns it off: the storage event carries it here.
  rtl.act(() => {
    localStorage.removeItem(STORED.hideSteps.name);
    window.dispatchEvent(new StorageEvent("storage", { key: STORED.hideSteps.name, storageArea: localStorage }));
  });
  expect(pressed()).toEqual(["false", "false"]);
  view.unmount();
});

test("when storage throws, the value lives in memory for the page", () => {
  const { STORED, readStored, writeStored } = stored;
  const real = sessionStorage;
  const refuse = () => {
    throw new Error("QuotaExceededError");
  };
  Object.defineProperty(globalThis, "sessionStorage", { value: { getItem: () => null, setItem: refuse, removeItem: refuse }, configurable: true, writable: true });
  writeStored(STORED.foldedProjects, ["p_1"]);
  expect(readStored(STORED.foldedProjects)).toEqual(["p_1"]);
  Object.defineProperty(globalThis, "sessionStorage", { value: real, configurable: true, writable: true });
});

test("the composer keeps an unsent draft and its files per task across a remount, adds shared text to it, and clears both once sent", async () => {
  const sent: unknown[] = [];
  const send = async (t: string, files: File[]) => void sent.push([t, files.map((f) => f.name)]);
  const render = (fill?: { text: string; key: number }) =>
    rtl.render(
      React.createElement(React.StrictMode, null, React.createElement(Composer, { placeholder: "Reply", draft: "t_draft", attach: true, onSend: send, ...(fill ? { fill } : {}) })),
      new QueryClient(),
    );
  let view = render();
  rtl.fireEvent.change(view.getByLabelText("Message"), { target: { value: "half a thought" } });
  rtl.fireEvent.change(view.container.querySelector("input[type=file]")!, { target: { files: [new File(["x"], "a.pdf")] } });
  view.unmount();

  view = render({ text: "https://example.com", key: 1 });
  const box = view.getByLabelText("Message") as HTMLTextAreaElement;
  expect(box.value).toBe("half a thought\n\nhttps://example.com");
  await rtl.act(async () => void rtl.fireEvent.keyDown(box, { key: "Enter", metaKey: true }));
  expect(sent).toEqual([["half a thought\n\nhttps://example.com", ["a.pdf"]]]);
  expect(view.queryByLabelText("Attached files")).toBeNull();
  expect(box.value).toBe("");
  expect(sessionStorage.getItem(stored.STORED.draft("t_draft").name)).toBeNull();
  view.unmount();
});
