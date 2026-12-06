// Web search through Exa's MCP server, and page fetches through the URL guard with HTML read as text.
import { fromHtml } from "hast-util-from-html";
import { toText } from "hast-util-to-text";
import type { Connections } from "../../ports/connections.ts";
import type { FetchedPage, Web } from "../../ports/web.ts";
import { guardedFetch, type Guard } from "../../net/fetch.ts";

export const EXA_MCP = "https://mcp.exa.ai/mcp";
const MAX_BYTES = 5_000_000;
const FETCH_MS = 20_000;

async function readCapped(res: Response, max: number): Promise<{ bytes: Uint8Array; cut: boolean }> {
  const reader = res.body?.getReader();
  if (!reader) return { bytes: new Uint8Array(), cut: false };
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return { bytes: Buffer.concat(parts), cut: false };
    parts.push(value);
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return { bytes: Buffer.concat(parts).subarray(0, max), cut: true };
    }
  }
}

type Tree = ReturnType<typeof fromHtml>;
type HNode = { type: string; tagName?: string; children?: HNode[] };

const find = (n: HNode, tag: string): HNode | null => {
  if (n.type === "element" && n.tagName === tag) return n;
  for (const c of n.children ?? []) {
    const hit = find(c, tag);
    if (hit) return hit;
  }
  return null;
};

/** HTML as the text a reader sees, with the title first. */
export function htmlText(html: string): string {
  const tree = fromHtml(html);
  const title = find(tree, "title") as Tree | null;
  const body = toText((find(tree, "main") ?? find(tree, "article") ?? tree) as Tree)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const t = title ? toText(title).trim() : "";
  return t ? `${t}\n\n${body}` : body;
}

export function web(o: { guard: Guard; connections: Connections; searchKey: () => string | null }): Web {
  const get = guardedFetch(o.guard);
  return {
    async search(query, { count, signal }) {
      const key = o.searchKey();
      const r = await o.connections.call({ url: EXA_MCP, ...(key ? { headers: { "x-api-key": key } } : {}) }, "web_search_exa", { query, objective: query, numResults: count }, signal);
      if (!r.ok) throw new Error(r.output);
      return r.output;
    },

    async fetch(url, { maxChars, signal }): Promise<FetchedPage> {
      const res = await get(url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(FETCH_MS)]),
        headers: { "user-agent": "Mozilla/5.0 (compatible; Cortex)", accept: "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5" },
      });
      const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
      const textual = !type || type.startsWith("text/") || /json|xml|javascript/.test(type);
      if (!textual)
        return { url: res.url || url, status: res.status, contentType: type, text: `[${type} content, ${res.headers.get("content-length") ?? "unknown"} bytes: not text]`, truncated: false };
      const { bytes, cut } = await readCapped(res, MAX_BYTES);
      const raw = new TextDecoder().decode(bytes);
      const text = type.includes("html") || (!type && /^\s*<(!doctype|html)/i.test(raw)) ? htmlText(raw) : raw;
      const truncated = cut || text.length > maxChars;
      return { url: res.url || url, status: res.status, contentType: type, text: text.slice(0, maxChars), truncated };
    },
  };
}
