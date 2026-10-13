import { describe, expect, test } from "bun:test";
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
