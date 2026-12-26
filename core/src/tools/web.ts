// Web search and page fetches, run by core: a page comes back as text, and Cortex's own addresses are refused.
import { z } from "zod";
import { itemsOf } from "../schedules/items.ts";
import { defineTool } from "./spec.ts";

export const webSearch = defineTool({
  name: "web_search",
  description: "Search the web. Returns titles, addresses and excerpts of the top results. Describe the page you want rather than listing keywords.",
  schema: z.object({
    query: z.string().min(1).max(500),
    count: z.number().int().min(1).max(20).optional().describe("Results to return (default 6)"),
  }),
  replay: "safe",
  gate: () => null,
  async run(a, ctx) {
    const text = await ctx.web.search(a.query, { count: a.count ?? 6, signal: ctx.signal });
    return { ok: true, output: text.trim() || "No results." };
  },
});

export const webFetch = defineTool({
  name: "web_fetch",
  description: "Fetch one web page or text file as plain text. Any other file is saved in the task's folder.",
  schema: z.object({ url: z.string().min(1).describe("An http or https address") }),
  replay: "safe",
  gate: () => null,
  async run(a, ctx) {
    const page = await ctx.web.fetch(a.url, { signal: ctx.signal });
    // In the first line, which the cap on a long result always keeps.
    const cut = page.cutAt ? ` · larger than ${page.cutAt / 1_000_000} MB; the rest was not read` : "";
    return {
      ok: page.status < 400,
      output: `${page.url} · ${page.status} · ${page.contentType || "unknown type"}${cut}\n\n${page.text || "(empty)"}`,
      items: itemsOf(page.text),
      ...(page.file ? { files: [page.file] } : {}),
    };
  },
});
