// The web port: search, and fetching one page as text.
export type FetchedPage = { url: string; status: number; contentType: string; text: string; truncated: boolean };

export interface Web {
  /** Results as readable text: titles, addresses and excerpts. */
  search(query: string, o: { count: number; signal: AbortSignal }): Promise<string>;
  /** Refuses private, loopback and link-local addresses at every redirect. */
  fetch(url: string, o: { maxChars: number; signal: AbortSignal }): Promise<FetchedPage>;
}
