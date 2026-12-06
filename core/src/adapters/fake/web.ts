// Web and reviewer stand-ins for tests: pages and search results from a map, and a reviewer that answers by command.
import type { Web } from "../../ports/web.ts";
import type { Review, ReviewCall, Reviewer } from "../../ports/reviewer.ts";

export function fakeWeb(pages: Record<string, string> = {}): Web & { searches: string[] } {
  const searches: string[] = [];
  return {
    searches,
    async search(query) {
      searches.push(query);
      return `Result for ${query}\nhttps://example.com/`;
    },
    async fetch(url, { maxChars }) {
      const text = pages[url];
      if (text === undefined) throw new Error(`${url} is not reachable`);
      return { url, status: 200, contentType: "text/plain", text: text.slice(0, maxChars), truncated: text.length > maxChars };
    },
  };
}

/** Caution for calls `judge` flags; `fail` throws instead, like an unreachable server. */
export function fakeReviewer(judge: (c: ReviewCall) => boolean | "fail" | "hang" = () => false): Reviewer & { calls: ReviewCall[] } {
  const calls: ReviewCall[] = [];
  return {
    calls,
    async review(call, signal): Promise<Review> {
      calls.push(call);
      const j = judge(call);
      if (j === "fail") throw new Error("reviewer unreachable");
      if (j === "hang") return new Promise((_, no) => signal.addEventListener("abort", () => no(signal.reason), { once: true }));
      return j
        ? { caution: true, reason: "The reviewer judged this may delete or overwrite something outside its working folder (91%)." }
        : { caution: false, reason: "The reviewer found nothing to ask about." };
    },
  };
}
