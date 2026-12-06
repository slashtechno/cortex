import { expect, test } from "bun:test";
import { pageLines, type LinePageOptions } from "../src/lines.ts";

/** The text as a stream of chunks of `size` bytes, so lines and characters straddle chunk edges. */
async function* chunked(text: string, size: number) {
  const bytes = new TextEncoder().encode(text);
  for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size);
}
const page = (text: string, o: Partial<LinePageOptions> = {}, size = 7) => pageLines(chunked(text, size), { offset: 1, limit: 1000, maxBytes: 1000, wrapBytes: 100, ...o });

test("lines are counted the same with or without a final newline, and an empty file has none", async () => {
  expect(await page("a\nb\n")).toEqual({ lines: ["a", "b"], total: 2, wrapped: false });
  expect(await page("a\nb")).toEqual({ lines: ["a", "b"], total: 2, wrapped: false });
  expect(await page("a\n\n")).toEqual({ lines: ["a", ""], total: 2, wrapped: false });
  expect(await page("")).toEqual({ lines: [], total: 0, wrapped: false });
});

test("a page starts at the offset, stops at the limit or the byte budget, and always holds one line", async () => {
  const text = Array.from({ length: 50 }, (_, i) => `row ${i + 1}`).join("\n");
  expect(await page(text, { offset: 49 })).toEqual({ lines: ["row 49", "row 50"], total: 50, wrapped: false });
  expect((await page(text, { offset: 10, limit: 2 })).lines).toEqual(["row 10", "row 11"]);
  expect((await page(text, { maxBytes: 12 })).lines).toEqual(["row 1", "row 2"]);
  expect((await page("a long first line\nb", { maxBytes: 17, wrapBytes: 17 })).lines).toEqual(["a long first line"]);
  expect(await page(text, { offset: 51 })).toEqual({ lines: [], total: 50, wrapped: false });
});

test("characters of two, three and four bytes survive every chunk size", async () => {
  const text = "zażółć gęślą jaźń\n日本語のテキスト\n🐢🐢🐢 emoji\n";
  for (let size = 1; size <= 9; size++) expect((await page(text, {}, size)).lines).toEqual(text.split("\n").slice(0, 3));
});

test("a line longer than a page is cut into pieces that never split a character, and its pieces are numbered as lines", async () => {
  const long = "é🐢".repeat(500);
  const text = `first\n${long}\nlast\n`;
  for (const size of [1, 5, 64, 100_000]) {
    const all = await page(text, { maxBytes: 200, wrapBytes: 10, limit: 100_000 }, size);
    expect(all.wrapped).toBe(true);
    expect(all.lines.length).toBeLessThan(all.total);
    const lines: string[] = [];
    for (let offset = 1; offset <= all.total; ) {
      const p = await page(text, { maxBytes: 200, wrapBytes: 10, offset }, size);
      expect(p.total).toBe(all.total);
      lines.push(...p.lines);
      offset += p.lines.length;
    }
    expect(lines[0]).toBe("first");
    expect(lines.at(-1)).toBe("last");
    expect(lines.slice(1, -1).join("")).toBe(long);
    for (const l of lines) expect(Buffer.byteLength(l)).toBeLessThanOrEqual(10);
    expect(lines.join("")).not.toContain("�");
  }
});

test("a line that fits a page is left whole however long it is", async () => {
  const line = "x".repeat(900);
  expect(await page(`${line}\nend`, { wrapBytes: 100 })).toEqual({ lines: [line, "end"], total: 2, wrapped: false });
});
