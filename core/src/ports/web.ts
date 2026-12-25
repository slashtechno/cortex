// The web port: search, and fetching one page as text.
import type { GivenFile } from "./box.ts";

// `file`: what the address holds when it is not text. `truncated`: more text follows past maxChars. `cutAt`: the page was larger than this many bytes, and the rest was never read.
export type FetchedPage = { url: string; status: number; contentType: string; text: string; truncated: boolean; cutAt?: number; file?: GivenFile };

/** What web search goes through, with its key. */
export type SearchEngine = { engine: "exa"; key: string | null } | { engine: "ollama"; key: string };

export interface Web {
  /** Results as readable text: titles, addresses and excerpts. */
  search(query: string, o: { count: number; signal: AbortSignal }): Promise<string>;
  /** Refuses private, loopback and link-local addresses at every redirect. */
  fetch(url: string, o: { maxChars: number; signal: AbortSignal }): Promise<FetchedPage>;
}
