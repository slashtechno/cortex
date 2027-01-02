// Web search for a session whose models come from Ollama Cloud, which includes it: https://docs.ollama.com/capabilities/web-search
// Claude Code has its own, and OpenCode has none for an account like this.
import { z } from "zod";
import { keyHeaders } from "../accounts/models.ts";
import { findAccount, offHere } from "../accounts/store.ts";
import { choicesOf } from "../boxes/store.ts";
import type { Session } from "../sessions/store.ts";
import { type Tool, tool } from "./tool.ts";

/** It can send whole pages, which would fill up the conversation. */
const excerpt = 4_000;

const webSearch = tool({
  name: "web_search",
  description:
    "Searches the web. Gives the title, address and an excerpt of each page. Open the address to read more.",
  input: z.object({ query: z.string().min(1), max_results: z.number().int().min(1).max(10).default(5) }),
  async run(input, { user_id, account_id, box }) {
    const account = findAccount(user_id, account_id);
    if (!account) throw new Error("The account of this session was removed");
    if (choicesOf(user_id, box).without.includes(account.id)) throw new Error(offHere(account));
    const response = await fetch("https://ollama.com/api/web_search", {
      method: "POST",
      headers: { ...keyHeaders(account), "content-type": "application/json" },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok)
      throw new Error(`Ollama's web search answered ${response.status}: ${await response.text()}`);
    const { results } = (await response.json()) as {
      results: { title: string; url: string; content: string }[];
    };
    return (
      results
        .map(({ title, url, content }) => `${title}\n${url}\n${content.slice(0, excerpt)}`)
        .join("\n\n") || "Nothing was found."
    );
  },
});

export const searchTools = ({ user_id, account_id }: Session): Tool[] =>
  findAccount(user_id, account_id)?.url.startsWith("https://ollama.com/") ? [webSearch] : [];
