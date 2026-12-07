// The app's CSP is the one the gateway sends, and another host's image in Markdown is a link, never a request.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CSP, DEV_CSP } from "../csp.ts";
import { inlineImage } from "../src/lib/images.ts";
import { isNewBuild, reloadForMissingChunk } from "../src/lib/build.ts";
import { installDom } from "./dom.ts";

let dom: ReturnType<typeof installDom>;
let rtl: typeof import("@testing-library/react/pure");
let React: typeof import("react");
let Markdown: typeof import("../src/components/Markdown.tsx").Markdown;

beforeAll(async () => {
  dom = installDom("http://localhost:5173/t/abc");
  rtl = await import("@testing-library/react/pure");
  React = await import("react");
  ({ Markdown } = await import("../src/components/Markdown.tsx"));
});
afterAll(async () => {
  rtl.cleanup();
  await dom.uninstall();
});

test("the gateway sends the app's CSP on every page and asset, and no third-party host may load images or be fetched", () => {
  const caddy = readFileSync(join(import.meta.dir, "../Caddyfile"), "utf8");
  expect(caddy).toContain(`header Content-Security-Policy "${CSP}"`);
  const spa = caddy.slice(caddy.indexOf("(spa) {"), caddy.indexOf("(cortex) {"));
  expect(spa.match(/import csp/g)).toHaveLength(2);
  expect(spa).toContain('Cache-Control "public, max-age=31536000, immutable"');
  expect(spa).toContain('Cache-Control "no-cache"');
  // Apps and the API keep their own headers.
  expect(caddy.slice(caddy.indexOf("(app) {"), caddy.indexOf(":8080 {"))).not.toContain("import csp");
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
  expect(container.querySelector("svg.lucide-image")).not.toBeNull();
});

test("a new build is noticed only when both ids are known and differ; a missing chunk reloads once", () => {
  expect(isNewBuild("a", { id: "b" })).toBe(true);
  expect(isNewBuild("a", { id: "a" })).toBe(false);
  expect(isNewBuild(null, { id: "b" })).toBe(false);
  expect(isNewBuild("a", null)).toBe(false);
  expect(isNewBuild("a", "<!doctype html>")).toBe(false);
  expect(isNewBuild("a", { id: "" })).toBe(false);

  const kv = new Map<string, string>();
  const store = { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, v) };
  let reloads = 0;
  const reload = location.reload;
  Object.defineProperty(location, "reload", { value: () => reloads++, configurable: true });
  const ev = () => new Event("vite:preloadError", { cancelable: true });
  expect(reloadForMissingChunk(ev(), 100_000, store)).toBe(true);
  expect(reloadForMissingChunk(ev(), 105_000, store)).toBe(false);
  expect(reloadForMissingChunk(ev(), 120_000, store)).toBe(true);
  expect(reloads).toBe(2);
  Object.defineProperty(location, "reload", { value: reload, configurable: true });
});
