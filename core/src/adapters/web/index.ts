// Web search through the engine the user picked, and page fetches through the guarded fetch with HTML read as text.
import { MAX_HELD_BYTES } from "../../ports/box.ts";
import type { Connections } from "../../ports/connections.ts";
import type { FetchedPage, SearchEngine, Web } from "../../ports/web.ts";
import { guardedFetch, readCapped } from "../../net/fetch.ts";
import type { PickAddress } from "../../net/egressProxy.ts";
import { MIMEType } from "node:util";
import { nameIn, servedName } from "../../net/fileNames.ts";
import { searchWith } from "./search.ts";
import { htmlText } from "../../net/html.ts";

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

export function web(o: { pick?: PickAddress; connections: Connections; engine: () => SearchEngine }): Web {
  const get = guardedFetch({ pick: o.pick });
  return {
    search: (query, how) => searchWith(o.engine(), { connections: o.connections, get })(query, how),

    async fetch(url, { maxChars, signal }): Promise<FetchedPage> {
      const res = await get(url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(FETCH_MS)]),
        headers: { "user-agent": "Mozilla/5.0 (compatible; Cortex)", accept: "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5" },
      });
      const type = essence(res.headers.get("content-type"));
      if (!isText(type)) {
        const page = { url: res.url || url, status: res.status, contentType: type, truncated: false };
        const read = await readCapped(res, MAX_HELD_BYTES).catch((e) => {
          if (signal.aborted) throw e;
          return null;
        });
        if (!read || read.cut) {
          const why = read ? `larger than ${MAX_HELD_BYTES / 1_000_000} MB` : "the download did not finish";
          return { ...page, text: `[${type}, not saved: ${why}. A command such as curl can download it.]` };
        }
        const { bytes } = read;
        return {
          ...page,
          text: `[${type}, ${bytes.length} bytes]`,
          ...(res.ok ? { file: { name: servedName(res.headers.get("content-disposition")) ?? nameIn(page.url), type, data: new Uint8Array(bytes) } } : {}),
        };
      }
      const { bytes, cut } = await readCapped(res, MAX_BYTES);
      const raw = new TextDecoder().decode(bytes);
      const text = type === "text/html" || type === "application/xhtml+xml" || (!type && /^\s*<(!doctype|html)/i.test(raw)) ? htmlText(raw) : raw;
      return { url: res.url || url, status: res.status, contentType: type, text: text.slice(0, maxChars), truncated: text.length > maxChars, ...(cut ? { cutAt: MAX_BYTES } : {}) };
    },
  };
}
