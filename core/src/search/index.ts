// Task search for the user and the agent alike: stemmed words, trigrams, titles and (with a search model) meaning, fused into one ranking of tasks.
import { taskFolder, replay, runState, STATE_WORD, viewState, type TaskHit, type SearchIndex, type SearchResult, type SearchVia } from "@cortex/shared";
import type { ChatMatch, ChatScope, Store } from "../store/index.ts";
import { fuse } from "./fuse.ts";
import type { Meaning } from "./meaning.ts";

export type Search = ReturnType<typeof createSearch>;

/** Tasks one search returns at most: a page to scan; past it, a narrower query serves better. */
export const MAX_HITS = 20;
/** Characters of a query; a longer one is a paragraph, not a search. */
export const MAX_QUERY = 300;
export type { ChatScope } from "../store/index.ts";

type Rows = Pick<Store, "chatWordHits" | "chatTrigramHits" | "chatTitleHits" | "events" | "task" | "project" | "projects" | "children" | "tasks">;

/** `meaning`: search by embeddings, when a search model is set. */
export function createSearch(o: { store: Rows; meaning?: Pick<Meaning, "hits" | "state" | "status"> }) {
  const { store } = o;
  return {
    /** The best `limit` tasks, one hit each: the snippet comes from the first list that found the task, in the order below. */
    async search(query: string, scope: ChatScope, limit: number): Promise<SearchResult> {
      const semantic = o.meaning?.state() ?? "off";
      const lists: [SearchVia, ChatMatch[]][] = [
        ["keyword", store.chatWordHits(query, scope, limit)],
        ["fuzzy", store.chatTrigramHits(query, scope, limit)],
        ["meaning", semantic === "off" ? [] : await o.meaning!.hits(query, scope, limit)],
        ["keyword", store.chatTitleHits(query, scope, limit)],
      ];
      const best = new Map<string, TaskHit>();
      for (const [via, list] of lists)
        for (const m of list) {
          const hit = best.get(m.taskId);
          if (!hit)
            best.set(m.taskId, { taskId: m.taskId, taskTitle: m.title, projectId: m.projectId, projectName: m.projectName, seq: m.seq, role: m.role, at: m.at, snippet: m.snippet, via: [via] });
          else if (!hit.via.includes(via)) hit.via.push(via);
        }
      const order = fuse(lists.map(([, list]) => list.map((m) => m.taskId)));
      // Only the hits shown are looked up for a parent.
      const withParent = (h: TaskHit): TaskHit => {
        const parentId = store.task(h.taskId)?.parentId;
        const parent = parentId ? store.task(parentId) : null;
        return parent ? { ...h, parentTitle: parent.title || "Untitled" } : h;
      };
      return { hits: order.slice(0, limit).map((id) => withParent(best.get(id)!)), semantic };
    },

    /** The tasks in scope, latest first, without children, which their parent lists. */
    list: (scope: ChatScope) =>
      store
        .tasks()
        .filter((t) => t.kind !== "child" && t.id !== scope.excludeTaskId && (!scope.projectId || t.projectId === scope.projectId))
        .map((t) => ({ id: t.id, title: t.title, projectName: store.project(t.projectId)?.name ?? "", state: STATE_WORD[runState(t.status)].toLowerCase(), at: t.updatedAt })),

    /** The project a name or slug names, case aside; null when none does. */
    projectNamed(name: string) {
      const n = name.trim().toLowerCase();
      const all = store.projects();
      // A name wins over another project's folder, which keeps the name it was made with.
      return all.find((p) => p.name.toLowerCase() === n) ?? all.find((p) => p.slug === n) ?? null;
    },

    projectNames: () => store.projects().map((p) => p.name),

    /** How far the search model has got through the tasks. */
    status: (): SearchIndex => o.meaning?.status() ?? { done: 0, total: 0, error: null },

    /** A task's title, project, folder, children, state and log as the view folds it; null when there is no such task. */
    read(taskId: string) {
      const task = store.task(taskId);
      if (!task) return null;
      const { items, status } = replay(store.events(taskId));
      return {
        title: task.title,
        folder: taskFolder(task),
        state: STATE_WORD[viewState(status)].toLowerCase(),
        projectName: store.project(task.projectId)?.name ?? "",
        children: store.children(taskId),
        items,
      };
    },
  };
}
