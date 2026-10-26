import { describe, expect, test } from "bun:test";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown } from "./Markdown.tsx";

const html = (src: string) => renderToStaticMarkup(<Markdown>{src}</Markdown>);
const mathCount = (h: string) => (h.match(/class="katex"/g) ?? []).length;

describe("Markdown math", () => {
  test("$$, \\(..\\) and \\[..\\] typeset", () => {
    expect(mathCount(html("a $$x^2$$ b"))).toBe(1);
    expect(mathCount(html("a \\(x^2\\) b"))).toBe(1);
    const d = html("\\[\\sum_k x\\]");
    expect(d).toContain("katex-display");
  });
  test("a single $ is text", () => {
    const h = html("It costs $20 or $30.");
    expect(mathCount(h)).toBe(0);
    expect(h).toContain("$20 or $30");
  });
  test("a single-dollar span typesets when it looks like math, prices stay text", () => {
    expect(mathCount(html("So $Q = 2.3\\times10^{5}\\ \\text{J}$ and $L_v (\\text{O}_2) = 2.1$."))).toBe(2);
    expect(mathCount(html("From $5 to $10, or $5-$10."))).toBe(0);
    expect(mathCount(html("| a |\n|---|\n| $m c \\Delta T$ |"))).toBe(1);
    expect(mathCount(html("`$x$` and\n\n```\n$y$\n```"))).toBe(0);
    expect(mathCount(html("a $$x$$ b"))).toBe(1);
  });
  test("a backslash escapes a delimiter", () => {
    expect(mathCount(html("price \\$\\$5 and \\$\\$6"))).toBe(0);
    const h = html("literal \\\\(x\\\\)");
    expect(mathCount(h)).toBe(0);
  });
  test("code is left alone", () => {
    const h = html("`\\(x\\)` and `$$y$$`\n\n```\n\\[z\\]\n```");
    expect(mathCount(h)).toBe(0);
  });
  test("bad TeX shows an error and does not throw", () => {
    expect(html("$$\\frac{$$")).toContain("katex-error");
  });
});

describe("KaTeX stylesheet", () => {
  test("matches the KaTeX version rehype-katex renders with", () => {
    const req = createRequire(import.meta.url);
    const renderer = createRequire(req.resolve("rehype-katex"))("katex/package.json").version;
    expect(req("katex/package.json").version).toBe(renderer);
  });
});
