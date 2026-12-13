// Web search and page fetches, run by core: a page comes back as text, and private or local addresses are refused.
import { z } from "zod";
import { defineTool } from "./spec.ts";
import { PAGE_NOTE_CHARS, WRAP_CHARS } from "./wrap.ts";

// A fetched page starts with its address and status line, then a blank line; a watch skips them, since they change on every read.
const fetchHead = (head: string) => [head, ""];
export const FETCH_HEAD_LINES = fetchHead("").length;

export const webSearch = defineTool({
  name: "web_search",
  description: "Search the web. Returns titles, addresses and excerpts of the top results. Describe the page you want rather than listing keywords.",
  schema: z.object({
    query: z.string().min(1).max(500).describe("What to find"),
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
  description: "Fetch one web page or text file and return it as plain text, a part at a time (use offset for more). Private and local addresses are refused.",
  schema: z.object({
    url: z.string().min(1).describe("An http or https address"),
    offset: z.number().int().min(0).optional().describe("Characters to skip, to read past the first part"),
  }),
  replay: "safe",
  gate: () => null,
  async run(a, ctx) {
    const from = a.offset ?? 0;
    const page = await ctx.web.fetch(a.url, { maxChars: from + ctx.resultChars, signal: ctx.signal });
    const head = `${page.url} · ${page.status} · ${page.contentType || "unknown type"}`;
    // A part is what one result may hold, less the address line (after redirects) and the note that names the next offset.
    const part = Math.max(WRAP_CHARS, ctx.resultChars - PAGE_NOTE_CHARS - head.length);
    const text = page.text.slice(from, from + part);
    const more =
      page.truncated || page.text.length > from + part
        ? `\n[More follows. Continue with offset ${from + text.length}.]`
        : page.cutAt
          ? `\n[The page is larger than ${page.cutAt / 1_000_000} MB; the rest was not read.]`
          : "";
    return { ok: page.status < 400, output: [...fetchHead(head), `${text || "(empty)"}${more}`].join("\n") };
  },
});
