// Chat search for the user and the agent alike: stemmed words, trigrams, titles and (with a search model) meaning, fused into one ranking of chats.
import type { ChatHit, SearchIndex, SearchResult, SearchVia } from "@cortex/shared";
import type { ChatMatch, ChatScope, Store } from "../store/index.ts";
import { fuse } from "./fuse.ts";
import type { Meaning } from "./meaning.ts";

export type Search = ReturnType<typeof createSearch>;

/** Chats one search returns at most: a page to scan; past it, a narrower query serves better. */
export const MAX_HITS = 20;
/** Characters of a query; a longer one is a paragraph, not a search. */
export const MAX_QUERY = 300;
export type { ChatScope } from "../store/index.ts";

type Rows = Pick<Store, "chatWordHits" | "chatTrigramHits" | "chatTitleHits" | "chatDocs" | "task" | "project">;

/** `meaning`: search by embeddings, when a search model is set. */
export function createSearch(o: { store: Rows; meaning?: Pick<Meaning, "hits" | "state" | "status"> }) {
  const { store } = o;
  return {
    /** The best `limit` chats, one hit each: the snippet comes from the first list that found the chat, in the order below. */
    async search(query: string, scope: ChatScope, limit: number): Promise<SearchResult> {
      const semantic = o.meaning?.state() ?? "off";
      const lists: [SearchVia, ChatMatch[]][] = [
        ["keyword", store.chatWordHits(query, scope, limit)],
        ["fuzzy", store.chatTrigramHits(query, scope, limit)],
        ["meaning", semantic === "off" ? [] : await o.meaning!.hits(query, scope, limit)],
        ["keyword", store.chatTitleHits(query, scope, limit)],
      ];
      const best = new Map<string, ChatHit>();
      for (const [via, list] of lists)
        for (const m of list) {
          const hit = best.get(m.taskId);
          if (!hit)
            best.set(m.taskId, { taskId: m.taskId, taskTitle: m.title, projectId: m.projectId, projectName: m.projectName, seq: m.seq, role: m.role, at: m.at, snippet: m.snippet, via: [via] });
          else if (!hit.via.includes(via)) hit.via.push(via);
        }
      const order = fuse(lists.map(([, list]) => list.map((m) => m.taskId)));
      return { hits: order.slice(0, limit).map((id) => best.get(id)!), semantic };
    },

    /** How far the search model has got through the chats. */
    status: (): SearchIndex => o.meaning?.status() ?? { done: 0, total: 0, error: null },

    /** A chat's title, project and messages and final replies from `fromSeq` on; null when there is no such chat. */
    read(taskId: string, fromSeq = 0) {
      const task = store.task(taskId);
      if (!task || task.kind === "home") return null;
      return { title: task.title, projectName: store.project(task.projectId)?.name ?? "", docs: store.chatDocs(taskId, fromSeq) };
    },
  };
}
