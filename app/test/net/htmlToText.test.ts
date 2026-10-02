// Pure: net/htmlToText.ts — what http_request hands the model for an HTML response.
import { expect, test } from "bun:test";
import { htmlToText, isHtmlContentType } from "../../src/net/htmlToText.ts";

test("strips scripts, styles and tags, keeps text with block boundaries", () => {
  const html = `<!doctype html><html><head><title>T</title><style>p{}</style></head>
    <body><script>var x = 1;</script><h1>Hello &amp; welcome</h1><p>One</p><p>Two&nbsp;words</p></body></html>`;
  expect(htmlToText(html)).toBe("Hello & welcome\nOne\nTwo words");
});

test("links keep their target inline", () => {
  expect(htmlToText(`<p>See <a href="https://x.test/a">the docs</a> now</p>`)).toBe("See the docs (https://x.test/a) now");
});

test("anchor and javascript links keep only their text", () => {
  expect(htmlToText(`<a href="#top">Top</a> <a href="javascript:void(0)">Go</a>`)).toBe("Top Go");
});

test("image alt text survives", () => {
  expect(htmlToText(`<img src="x.png" alt="USPS logo">`)).toBe("[image: USPS logo]");
});

test("isHtmlContentType uses the header, falling back to sniffing when absent", () => {
  expect(isHtmlContentType({ "Content-Type": "text/html; charset=utf-8" }, "")).toBe(true);
  expect(isHtmlContentType({ "content-type": "application/json" }, "<html>")).toBe(false);
  expect(isHtmlContentType({}, "<!DOCTYPE html><html>")).toBe(true);
  expect(isHtmlContentType({}, '{"a":1}')).toBe(false);
});
