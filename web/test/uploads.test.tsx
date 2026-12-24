// Uploads outlive the Files page: a failure is still there to see on the way back.
import { expect, test } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import { createElement } from "react";
import { useDom } from "./dom.ts";

const rtl = useDom();

test("an upload that fails after the user left Files is listed on return", async () => {
  const { api, ApiError } = await import("../src/lib/api.ts");
  const { Files } = await import("../src/routes/Files.tsx");
  const real = { ...api };
  let fail = (_: Error) => {};
  Object.assign(api, {
    projects: async () => [],
    tasks: async () => [],
    files: async (path: string) => ({ path, entries: [] }),
    upload: () => new Promise((_, reject) => (fail = reject)),
  });
  const open = () => rtl.render(createElement(Files), new QueryClient());

  const first = open();
  const picker = first.container.querySelector("input[type=file]")!;
  Object.defineProperty(picker, "files", { value: [new File(["x"], "report.pdf")] });
  await rtl.act(async () => void rtl.fireEvent.change(picker));
  first.unmount();
  await rtl.act(async () => fail(new ApiError("The disk is full.", 507)));

  const second = open();
  expect(second.container.textContent).toContain("report.pdf");
  expect(second.container.textContent).toContain("The disk is full.");
  second.unmount();
  Object.assign(api, real);
});
