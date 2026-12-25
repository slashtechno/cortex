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

test("the composer keeps an unsent draft and its files per task across a remount and clears both once sent", async () => {
  const sent: unknown[] = [];
  const send = async (t: string, files: File[]) => void sent.push([t, files.map((f) => f.name)]);
  const render = () =>
    rtl.render(
      React.createElement(React.StrictMode, null, React.createElement(Composer, { placeholder: "Reply", draft: stored.STORED.draft("t_draft"), attach: true, onSend: send })),
      new QueryClient(),
    );
  let view = render();
  rtl.fireEvent.change(view.getByLabelText("Message"), { target: { value: "half a thought" } });
  rtl.fireEvent.change(view.container.querySelector("input[type=file]")!, { target: { files: [new File(["x"], "a.pdf")] } });
  view.unmount();

  view = render();
  const box = view.getByLabelText("Message") as HTMLTextAreaElement;
  expect(box.value).toBe("half a thought");
  await rtl.act(async () => void rtl.fireEvent.keyDown(box, { key: "Enter", metaKey: true }));
  expect(sent).toEqual([["half a thought", ["a.pdf"]]]);
  expect(view.queryByLabelText("Attached files")).toBeNull();
  expect(box.value).toBe("");
  expect(sessionStorage.getItem(stored.STORED.draft("t_draft").name)).toBeNull();
  view.unmount();
});

test("a task opened again while its message is still sending shows it as sending, then empty, and shows why it failed", async () => {
  let settle!: { ok: () => void; fail: (e: Error) => void };
  let sends = 0;
  const qc = new QueryClient();
  const render = () =>
    rtl.render(
      React.createElement(Composer, { placeholder: "Reply", draft: stored.STORED.draft("t_leave"), attach: true, onSend: () => (sends++, new Promise<void>((ok, fail) => (settle = { ok, fail }))) }),
      qc,
    );
  const sendAndLeave = async () => {
    const view = render();
    rtl.fireEvent.change(view.getByLabelText("Message"), { target: { value: "with a big file" } });
    rtl.fireEvent.change(view.container.querySelector("input[type=file]")!, { target: { files: [new File(["x"], "a.pdf")] } });
    await rtl.act(async () => void rtl.fireEvent.submit(view.container.querySelector("form")!));
    view.unmount();
    const back = render();
    const box = back.getByLabelText("Message") as HTMLTextAreaElement;
    expect(box.readOnly).toBe(true);
    await rtl.act(async () => void rtl.fireEvent.submit(back.container.querySelector("form")!));
    return { back, box };
  };
  let { back, box } = await sendAndLeave();
  await rtl.act(async () => settle.fail(new Error("The upload was cut off.")));
  expect(back.getByText("The upload was cut off.")).toBeTruthy();
  expect(box.value).toBe("with a big file");
  back.unmount();
  ({ back, box } = await sendAndLeave());
  await rtl.act(async () => settle.ok());
  expect(box.value).toBe("");
  expect(back.queryByLabelText("Attached files")).toBeNull();
  expect(sends).toBe(2);
  back.unmount();
});
