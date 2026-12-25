// File previews: a changed file is loaded again, no column is dropped, times survive, and links reach the files they name.
import { beforeAll, expect, test } from "bun:test";
import * as React from "react";
import { QueryClient } from "@tanstack/react-query";
import type { FilePreview } from "@cortex/shared";
import { useDom } from "./dom.ts";

const rtl = useDom();
let Preview: typeof import("../src/components/files/Preview.tsx").Preview;
let cell: typeof import("../src/components/files/previews/Sheets.tsx").cell;

beforeAll(async () => {
  ({ Preview } = await import("../src/components/files/Preview.tsx"));
  ({ cell } = await import("../src/components/files/previews/Sheets.tsx"));
});

let file: Partial<FilePreview> = {};
const show = (path: string) => {
  globalThis.fetch = (async () => Response.json({ path, text: "", size: 1, mtime: 1, truncated: false, binary: false, ...file })) as never;
  const qc = new QueryClient();
  return { qc, view: rtl.render(React.createElement(Preview, { path }), qc) };
};

test("an open image is loaded again when its file changes, and left alone when it has not", async () => {
  file = { binary: true, mtime: 1 };
  const { qc, view } = show("projects/home/t_1/chart.png");
  const first = (await view.findByAltText("chart.png")) as HTMLImageElement;
  await rtl.act(() => qc.invalidateQueries({ queryKey: ["preview"] }));
  expect(view.getByAltText("chart.png")).toBe(first);
  file.mtime = 2;
  await rtl.act(() => qc.invalidateQueries({ queryKey: ["preview"] }));
  await rtl.waitFor(() => expect((view.getByAltText("chart.png") as HTMLImageElement).src).not.toBe(first.src));
});

test("a CSV whose first line is a lone title keeps every column", async () => {
  file = { text: "Export\nDate,Amount\n2026-01-02,4\n" };
  const { view } = show("projects/home/t_1/export.csv");
  expect(await view.findByText("Amount")).toBeTruthy();
});

test("a sheet's time and a date with a time are shown whole", () => {
  expect(["1899-12-31T09:30:00Z", "2025-12-09T09:30:00Z", "2025-12-09T00:00:00Z"].map((t) => cell(new Date(t)))).toEqual(["09:30", "2025-12-09 09:30", "2025-12-09"]);
});

test("a reference-style or raw HTML link to a file beside the document opens that file, at the heading it names", async () => {
  file = { text: 'See the [guide][g] or <a href="./b.md#part-two">part two</a>.\n\n[g]: ./guide.md' };
  const { view } = show("projects/home/t_1/index.md");
  const link = (await view.findByText("guide")).closest("a")!;
  expect(decodeURIComponent(link.href)).toContain("projects/home/t_1/guide.md");
  expect(link.target).toBe("");
  expect(new URL(view.getByText("part two").closest("a")!.href).searchParams.get("at")).toBe("part-two");
});
