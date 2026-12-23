// A step with reasoning but no text is nudged once per run; web tools return text from the Web port.
import { searchWith } from "../src/adapters/web/search.ts";
import { expect, test } from "bun:test";
import { lastSent, rig, settled } from "./helpers.ts";

test("a thinking-only step gets one nudge, and a second one ends the run without another", async () => {
  const r = rig([{ text: "", thinking: "hmm" }, { text: "", thinking: "still hmm" }, { text: "", thinking: "a" }, { text: "answer" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "q");
  let v = await settled(r.store, t.id);
  expect(r.model.requests).toHaveLength(2);
  expect(lastSent(r.model.requests[1]!)).toMatchObject({ role: "user", text: expect.stringContaining("had reasoning but no text") });
  expect(v.items.filter((i) => i.kind === "notice")).toHaveLength(1);
  expect(v.items.at(-1)).toMatchObject({ kind: "assistant", text: "", thinking: "still hmm" });

  // A new run may be nudged again.
  r.send(t.id, "again");
  v = await settled(r.store, t.id);
  expect(r.model.requests).toHaveLength(4);
  expect(v.items.at(-1)).toMatchObject({ kind: "assistant", text: "answer" });
  r.close();
});

test("web_search and web_fetch run without asking, even in Strict, and return text", async () => {
  const r = rig([
    {
      text: "",
      calls: [
        { tool: "web_search", args: { query: "bun sqlite" } },
        { tool: "web_fetch", args: { url: "https://docs.example/a" } },
        { tool: "web_fetch", args: { url: "https://docs.example/b", offset: 3 } },
      ],
    },
    { text: "done" },
  ]);
  r.web.fetch = async (url, { maxChars }) => {
    const text = url.endsWith("/a") ? "Page A text" : "0123456789";
    return { url, status: 200, contentType: "text/html", text: text.slice(0, maxChars), truncated: false };
  };
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "look up");
  const v = await settled(r.store, t.id);
  const tools = v.items.filter((i) => i.kind === "tool");
  expect(tools.map((x) => x.kind === "tool" && x.state)).toEqual(["ok", "ok", "ok"]);
  expect(tools[0]).toMatchObject({ output: expect.stringContaining("Result for bun sqlite") });
  expect(tools[1]).toMatchObject({ output: expect.stringContaining("Page A text") });
  expect(tools[2]).toMatchObject({ output: expect.stringContaining("3456789") });
  r.close();
});

test("the web adapter turns HTML into text without scripts or styles, and refuses blocked addresses", async () => {
  const { web } = await import("../src/adapters/web/index.ts");
  const server = Bun.serve({
    port: 0,
    fetch: () =>
      new Response(`<html><head><title>Docs</title><style>p{}</style><script>alert(1)</script></head><body><nav>x</nav><main><h1>Hello</h1><p>World <b>bold</b></p></main></body></html>`, {
        headers: { "content-type": "text/html" },
      }),
  });
  try {
    const w = web({
      pick: async () => ["127.0.0.1"],
      connections: { listTools: async () => [], call: async () => ({ ok: true, output: "" }), authorize: async () => null, finishAuthorize: async () => {} },
      engine: () => ({ engine: "exa", key: null }),
    });
    const page = await w.fetch(`http://127.0.0.1:${server.port}/`, { maxChars: 10_000, signal: AbortSignal.timeout(5000) });
    expect(page.text).toContain("Docs");
    expect(page.text).toContain("Hello");
    expect(page.text).toContain("World bold");
    expect(page.text).not.toContain("alert");
    const blocked = web({
      connections: { listTools: async () => [], call: async () => ({ ok: true, output: "" }), authorize: async () => null, finishAuthorize: async () => {} },
      engine: () => ({ engine: "exa", key: null }),
    });
    await expect(blocked.fetch(`http://127.0.0.1:${server.port}/`, { maxChars: 100, signal: AbortSignal.timeout(5000) })).rejects.toThrow("does not open");
  } finally {
    server.stop(true);
  }
});

test("with web search set to None a task has no web_search, a removed provider means Exa again, and Ollama's search gets the count its API reads", async () => {
  const r = rig([{ text: "", calls: [{ tool: "web_search", args: { query: "x" } }] }, { text: "done" }]);
  const cloud = r.store.createProvider({ kind: "ollama-cloud", name: "Cloud", url: "https://ollama.com", apiKey: r.vault.seal("key"), options: {} });
  const id = typeof cloud === "string" ? cloud : cloud.id;
  r.webSearch.set({ use: id });
  expect(r.webSearch.engine()).toEqual({ engine: "ollama", key: "key" });
  r.webSearch.set({ use: "none" });
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "look up");
  const v = await settled(r.store, t.id);
  expect(v.items.find((i) => i.kind === "tool")).toMatchObject({ state: "error" });
  r.webSearch.set({ use: id });
  r.models.remove(id);
  expect(r.webSearch.settings()).toMatchObject({ use: "exa", providers: [] });
  r.close();

  let sent: unknown;
  const get = (async (_url: string, init: RequestInit) => {
    sent = JSON.parse(String(init.body));
    return Response.json({ results: [{ title: "Docs", url: "https://docs.example.com/", content: "Text" }] });
  }) as unknown as typeof fetch;
  const connections = { listTools: async () => [], call: async () => ({ ok: true, output: "" }), authorize: async () => null, finishAuthorize: async () => {} };
  expect(await searchWith({ engine: "ollama", key: "key" }, { connections, get })("x", { count: 20, signal: AbortSignal.timeout(1000) })).toBe("Docs\nhttps://docs.example.com/\nText");
  expect(sent).toEqual({ query: "x", max_results: 10 });
});
