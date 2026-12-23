// The web search engines, each turning a query into readable text: Exa through its MCP server, and Ollama's API with an Ollama Cloud key.
import { z } from "zod";
import type { Connections } from "../../ports/connections.ts";
import type { SearchEngine, Web } from "../../ports/web.ts";

const EXA_MCP = "https://mcp.exa.ai/mcp";
const OLLAMA_SEARCH = "https://ollama.com/api/web_search";
// The most Ollama's API returns.
const OLLAMA_MAX = 10;
// Ollama can send a result's whole page, up to half a million characters.
const EXCERPT_CHARS = 4000;
const excerpt = (t: string) => (t.length > EXCERPT_CHARS ? `${t.slice(0, EXCERPT_CHARS)}\n[Excerpt cut; web_fetch reads the whole page.]` : t);
const OllamaResults = z.object({ results: z.array(z.object({ title: z.string().optional(), url: z.string().optional(), content: z.string() })) });

type Search = Web["search"];

const exa =
  (connections: Connections, key: string | null): Search =>
  async (query, { count, signal }) => {
    const r = await connections.call({ url: EXA_MCP, ...(key ? { headers: { "x-api-key": key } } : {}) }, "web_search_exa", { query, objective: query, numResults: count }, signal);
    if (!r.ok) throw new Error(r.output);
    return r.output;
  };

const ollama =
  (get: typeof fetch, key: string): Search =>
  async (query, { count, signal }) => {
    // Not through the ollama package, which names the count maxResults where the API reads max_results.
    const res = await get(OLLAMA_SEARCH, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ query, max_results: Math.min(count, OLLAMA_MAX) }),
      signal,
    });
    if (!res.ok) throw new Error(`Ollama's web search answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const { results } = OllamaResults.parse(await res.json());
    return results.map((r) => [r.title, r.url, excerpt(r.content)].filter(Boolean).join("\n")).join("\n\n");
  };

export const searchWith = (e: SearchEngine, o: { connections: Connections; get: typeof fetch }): Search => (e.engine === "ollama" ? ollama(o.get, e.key) : exa(o.connections, e.key));
