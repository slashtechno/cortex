// The web search the user picked: Exa, an Ollama Cloud provider with its key, or none, as when an MCP server does the searching.
import type { WebSearchSettings } from "@cortex/shared";
import type { SearchEngine } from "../ports/web.ts";
import type { Store } from "../store/index.ts";
import type { Vault } from "../vault/index.ts";
import { Invalid } from "./index.ts";

export type WebSearch = ReturnType<typeof createWebSearch>;

export function createWebSearch({ store, vault }: { store: Store; vault: Vault }) {
  // Offered with its key only, since a search needs it.
  const cloud = () => store.providers().filter((p) => p.kind === "ollama-cloud" && p.apiKey);
  /** The choice, or Exa once its provider is gone. */
  const choice = () => {
    const { webSearch } = store.home();
    return webSearch === "none" || cloud().some((p) => p.id === webSearch) ? webSearch : "exa";
  };
  return {
    settings: (): WebSearchSettings => ({ use: choice(), hasKey: !!store.home().searchKey, providers: cloud().map((p) => ({ id: p.id, name: p.name })) }),

    set(o: { use?: string; key?: string | null }) {
      if (o.use !== undefined && !["exa", "none"].includes(o.use) && !cloud().some((p) => p.id === o.use)) throw new Invalid("Choose Exa, None or an Ollama Cloud provider that has a key.");
      store.setHome({ ...(o.use === undefined ? {} : { webSearch: o.use }), ...(o.key === undefined ? {} : { searchKey: o.key ? vault.seal(o.key) : null }) });
    },

    on: () => choice() !== "none",

    engine(): SearchEngine {
      const p = cloud().find((p) => p.id === choice());
      if (p) return { engine: "ollama", key: vault.open(p.apiKey!) };
      const { searchKey } = store.home();
      return { engine: "exa", key: searchKey ? vault.open(searchKey) : null };
    },
  };
}
