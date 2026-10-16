import { describe, expect, test } from "bun:test";
import { renderArtifactTool } from "../../src/runtime/tools/artifacts.ts";
import type { ToolSpec } from "../../src/runtime/toolSpec.ts";
import { makeMemoryBox } from "../helpers/fakeRuntime.ts";

const setup = async (files: Record<string, string> = {}, existing: { id: string; kind: string; title?: string }[] = []) => {
  const box = makeMemoryBox();
  for (const [p, c] of Object.entries(files)) await box.fs("/w").writeFile(p, c);
  const call = (args: unknown) => renderArtifactTool.run(renderArtifactTool.schema.parse(args), { box, cwd: "/w", artifacts: async () => existing } as unknown as Parameters<ToolSpec["run"]>[1]);
  return { call };
};

describe("render_artifact", () => {
  test("inline content is shown as given", async () => {
    const { call } = await setup();
    const r = await call({ kind: "html", content: "<p>hi</p>" });
    expect(r.details).toEqual({ artifact: { artifact: "html", content: "<p>hi</p>", title: undefined, key: expect.stringMatching(/^[0-9a-f]{8}$/) } });
  });

  test("an existing id is updated, an unknown one is an error that lists what the chat has", async () => {
    const { call } = await setup({}, [{ id: "ab12cd34", kind: "markdown", title: "Plan" }]);
    const update = await call({ kind: "markdown", content: "v2", id: "ab12cd34" });
    expect(update.text).toContain("Updated");
    expect((update.details as { artifact: { key: string } }).artifact.key).toBe("ab12cd34");
    const miss = await call({ kind: "markdown", content: "v2", id: "zzzz" });
    expect(miss.isError).toBe(true);
    expect(miss.details).toBeUndefined();
    expect(miss.text).toContain("ab12cd34 · markdown · Plan");
  });

  test("a path is read when called and embedded", async () => {
    const { call } = await setup({ "page.html": "<h1>x</h1>" });
    const r = await call({ kind: "html", path: "page.html" });
    expect((r.details as { artifact: { content: string } }).artifact.content).toBe("<h1>x</h1>");
  });

  test("exactly one of content and path", () => {
    const parse = (a: unknown) => renderArtifactTool.schema.safeParse(a).success;
    expect(parse({ kind: "html" })).toBe(false);
    expect(parse({ kind: "html", content: "<p/>", path: "a.html" })).toBe(false);
  });

  test("html or svg without markup is an error, not a blank card", async () => {
    const { call } = await setup();
    for (const kind of ["html", "svg"]) {
      for (const content of ["PLACEHOLDER", "/workspace/chats/abc/page.html"]) {
        const r = await call({ kind, content });
        expect(r.isError).toBe(true);
        expect(r.details).toBeUndefined();
      }
    }
  });

  test("markdown and mermaid are not checked for markup", async () => {
    const { call } = await setup();
    expect((await call({ kind: "markdown", content: "just text" })).isError).toBeUndefined();
    expect((await call({ kind: "mermaid", content: "graph TD; A-->B" })).isError).toBeUndefined();
  });

  test("a missing file fails the call", async () => {
    const { call } = await setup();
    await expect(call({ kind: "html", path: "nope.html" })).rejects.toThrow();
  });
});

describe("render_artifact size", () => {
  test("an oversize file is refused before it is read", async () => {
    const { call } = await setup({ "big.html": `<p>${"x".repeat(1_000_001)}</p>` });
    await expect(call({ kind: "html", path: "big.html" })).rejects.toThrow(/over the 1MB limit/);
  });
});
