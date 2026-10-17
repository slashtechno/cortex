import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { FilePreview } from "./FilePreview.tsx";

const html = (name: string, size = 10) => renderToStaticMarkup(<FilePreview name={name} url="/f?path=x" size={size} version="v1" />);

test("an image is shown as an image keyed by the file's version", () => {
  expect(html("a.png")).toContain('src="/f?path=x&amp;v=v1"');
});

test("an unknown type says it has no preview", () => {
  expect(html("a.bin")).toContain("no preview");
});

test("a text file over the fetch limit is not read", () => {
  expect(html("a.log", 6_000_000)).toContain("too large");
});

test("a readable text file starts out loading", () => {
  expect(html("a.md")).toContain("Loading");
});

test("an svg is read before it is drawn", () => {
  expect(html("a.svg")).toContain("Loading");
});

test("an image url without a query still gets a version", () => {
  expect(renderToStaticMarkup(<FilePreview name="a.png" url="/f" size={1} version="v1" />)).toContain('src="/f?v=v1"');
});
