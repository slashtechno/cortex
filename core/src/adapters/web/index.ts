// Web search through Exa's MCP server, and page fetches through the guarded fetch with HTML read as text.
import type { Connections } from "../../ports/connections.ts";
import type { FetchedPage, Web } from "../../ports/web.ts";
import { guardedFetch, readCapped } from "../../net/fetch.ts";
import type { PickAddress } from "../../net/egressProxy.ts";
import { MIMEType } from "node:util";
import { htmlText } from "../../net/html.ts";

const EXA_MCP = "https://mcp.exa.ai/mcp";
// Reading HTML as text takes about 90 times the page in memory; 5 MB still pages out over a million characters.
const MAX_BYTES = 5_000_000;
const FETCH_MS = 20_000;
const TEXT_TYPES = new Set(["application/json", "application/xml", "application/javascript", "application/ecmascript", "application/xhtml+xml"]);

/** A Content-Type's essence, such as "text/html", or "" when it is missing or malformed. */
const essence = (h: string | null) => {
  try {
    return h ? new MIMEType(h).essence : "";
  } catch {
    return "";
  }
};

/** Whether a type is text: text/*, JSON or XML by name or by +json and +xml suffix; an Office file is a zip, not XML. */
const isText = (t: string) => !t || t.startsWith("text/") || TEXT_TYPES.has(t) || t.endsWith("+json") || t.endsWith("+xml");

export function web(o: { pick?: PickAddress; connections: Connections; searchKey: () => string | null }): Web {
  const get = guardedFetch({ pick: o.pick });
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
      const type = essence(res.headers.get("content-type"));
      if (!isText(type))
        return { url: res.url || url, status: res.status, contentType: type, text: `[${type} content, ${res.headers.get("content-length") ?? "unknown"} bytes: not text]`, truncated: false };
      const { bytes, cut } = await readCapped(res, MAX_BYTES);
      const raw = new TextDecoder().decode(bytes);
      const text = type === "text/html" || type === "application/xhtml+xml" || (!type && /^\s*<(!doctype|html)/i.test(raw)) ? htmlText(raw) : raw;
      return { url: res.url || url, status: res.status, contentType: type, text: text.slice(0, maxChars), truncated: text.length > maxChars, ...(cut ? { cutAt: MAX_BYTES } : {}) };
    },
  };
}
