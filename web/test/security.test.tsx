// The app's CSP keeps images and fetches on this origin, and another host's image in Markdown is a link, never a request.
import { beforeAll, expect, test } from "bun:test";
import * as React from "react";
import { CSP, DEV_CSP } from "@cortex/shared";
import { inlineImage } from "../src/lib/images.ts";
import { isNewBuild, reloadForMissingChunk } from "../src/lib/build.ts";
import { useDom } from "./dom.ts";

const rtl = useDom("http://localhost:5173/t/abc");
let Markdown: typeof import("../src/components/Markdown.tsx").Markdown;

beforeAll(async () => {
  ({ Markdown } = await import("../src/components/Markdown.tsx"));
});

test("no third-party host may load images, scripts or be fetched, and no page may frame the app", () => {
  const directive = (p: string, name: string) => p.split("; ").find((d) => d.startsWith(`${name} `));
  expect(directive(CSP, "img-src")).toBe("img-src 'self' data: blob:");
  expect(directive(CSP, "connect-src")).toBe("connect-src 'self'");
  expect(directive(CSP, "script-src")).toBe("script-src 'self'");
  expect(directive(CSP, "frame-ancestors")).toBe("frame-ancestors 'none'");
  expect(directive(DEV_CSP, "img-src")).toBe("img-src 'self' data: blob:");
});

test("only same-origin, data: and blob: images load inline", () => {
  const origin = "http://localhost:5173";
  expect(inlineImage("/api/files/raw?path=a.png", origin)).toBe(true);
  expect(inlineImage("diagram.png", origin)).toBe(true);
  expect(inlineImage("http://localhost:5173/x.png", origin)).toBe(true);
  expect(inlineImage("data:image/png;base64,AAAA", origin)).toBe(true);
  expect(inlineImage("blob:http://localhost:5173/1234", origin)).toBe(true);
  expect(inlineImage("https://evil.example/?d=secret", origin)).toBe(false);
  expect(inlineImage("//evil.example/x.png", origin)).toBe(false);
  expect(inlineImage("http://localhost:8080/x.png", origin)).toBe(false);
  expect(inlineImage("javascript:alert(1)", origin)).toBe(false);
});

test("a remote image in Markdown or raw HTML renders as a link showing its address", async () => {
  const url = "https://evil.example/pixel.png?d=SECRET";
  const { container } = rtl.render(React.createElement(Markdown, { text: `Before ![leak](${url}) and <img src="https://evil.example/raw.png"> \n\n![ok](/icon.svg)` }));
  await rtl.waitFor(() => expect(container.textContent).toContain(url));
  const srcs = [...container.querySelectorAll("img")].map((i) => i.getAttribute("src"));
  expect(srcs.some((s) => s?.includes("evil.example"))).toBe(false);
  expect(srcs.some((s) => s?.endsWith("/icon.svg"))).toBe(true);
  expect(container.textContent).toContain("https://evil.example/raw.png");
});

test("a new build is noticed only when both ids are known and differ; a missing chunk reloads once", () => {
  expect(isNewBuild("a", { id: "b" })).toBe(true);
  expect(isNewBuild("a", { id: "a" })).toBe(false);
  expect(isNewBuild(null, { id: "b" })).toBe(false);
  expect(isNewBuild("a", null)).toBe(false);
  expect(isNewBuild("a", "<!doctype html>")).toBe(false);
  expect(isNewBuild("a", { id: "" })).toBe(false);

  let reloads = 0;
  const reload = location.reload;
  Object.defineProperty(location, "reload", { value: () => reloads++, configurable: true });
  const ev = () => new Event("vite:preloadError", { cancelable: true });
  expect(reloadForMissingChunk(ev(), 100_000)).toBe(true);
  expect(reloadForMissingChunk(ev(), 105_000)).toBe(false);
  expect(reloadForMissingChunk(ev(), 120_000)).toBe(true);
  expect(reloads).toBe(2);
  Object.defineProperty(location, "reload", { value: reload, configurable: true });
});

test("a link to a heading or a footnote scrolls inside its own document and opens nothing", async () => {
  const text = "[Setup](#1-the-set-up) and a note[^1].\n\n## 1. The set-up\n\nText.\n\n[^1]: The note.";
  const { container } = rtl.render(React.createElement(React.Fragment, null, React.createElement(Markdown, { text }), React.createElement(Markdown, { text })));
  const [, second] = await rtl.waitFor(() => {
    const docs = container.querySelectorAll(".prose-log");
    expect(docs[1]?.querySelector("h2")).toBeTruthy();
    return docs;
  });
  const went: Element[] = [];
  for (const el of container.querySelectorAll("[id]")) el.scrollIntoView = () => void went.push(el);
  for (const a of second!.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')) {
    expect(a.target).toBe("");
    expect(rtl.fireEvent.click(a)).toBe(false);
  }
  expect(went.map((e) => e.tagName)).toEqual(["H2", "LI", "A"]);
  expect(went.every((e) => second!.contains(e))).toBe(true);
});
