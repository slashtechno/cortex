// Memories the user kept, rendered into a task's prefix within a token budget, and searched on demand.
import { count, estimateTokens, MEMORY_CHARS, type BulkResult, type LoadedMemory, type MemoryState, type MemoryBulkAction, type MemoryKind, type MemorySummary } from "@cortex/shared";
import { UNCATEGORIZED, type Memory, type Store } from "../store/index.ts";

export type Memories = ReturnType<typeof createMemories>;

export class Invalid extends Error {}

export { MEMORY_CHARS };
export type Rendered = { text: string; loaded: LoadedMemory[]; more: number; tokens: number; budget: number };

const HEAD = "Memories the user kept. Instructions are standing orders. Use a fact only when it bears on the task; it may be out of date.";
const line = (n: Pick<Memory, "text">) => `- ${n.text.replace(/\s+/g, " ").trim()}`;

/** Instructions first, then the newest facts, while they fit in `budget` estimated tokens; the rest are named as a count to search. */
export function renderMemories(memories: Memory[], budget: number): Rendered {
  const loaded: LoadedMemory[] = [];
  let used = estimateTokens(HEAD) + 8;
  let more = 0;
  for (const n of memories) {
    const cost = estimateTokens(line(n)) + 1;
    if (more || used + cost > budget) {
      more++;
      continue;
    }
    used += cost;
    loaded.push({ id: n.id, kind: n.kind, text: n.text });
  }
  if (!loaded.length && !more) return { text: "", loaded, more, tokens: 0, budget };
  const part = (kind: MemoryKind, title: string) => {
    const xs = loaded.filter((n) => n.kind === kind);
    return xs.length ? [`${title}:`, ...xs.map(line)] : [];
  };
  const text = [HEAD, ...part("instruction", "Instructions"), ...part("fact", "Facts"), ...(more ? [`${count(more, "more memory")}: use search_memories.`] : [])].join("\n");
  return { text, loaded, more, tokens: estimateTokens(text), budget };
}

const clean = (text: string) => {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) throw new Invalid("Write the memory.");
  if (t.length > MEMORY_CHARS) throw new Invalid(`A memory is at most ${MEMORY_CHARS} characters (this one is ${t.length}). Keep detail in a file.`);
  return t;
};

/** `maxTokens`: the budget from Settings, Limits. */
export function createMemories(o: { store: Store; maxTokens: () => number }) {
  const { store } = o;
  const scope = (projectId: string) => [...new Set([UNCATEGORIZED, projectId])];
  const summary = (n: Memory): MemorySummary => ({ ...n, tokens: estimateTokens(line(n)) });

  const memories = {
    /** What a task in this project loads: Uncategorized's memories and the project's own. */
    render: (projectId: string): Rendered => renderMemories(store.projectMemories(scope(projectId)), o.maxTokens()),

    state(projectId: string): MemoryState {
      const r = memories.render(projectId);
      return {
        projectId,
        memories: store.projectMemories([projectId]).map(summary),
        suggested: store.suggestedMemories().map(summary),
        loaded: { tokens: r.tokens, budget: r.budget, memories: r.loaded.length, more: r.more },
      };
    },

    /**
     * `kept` false saves a suggestion no task loads until the user keeps it; the same text in scope returns the memory already there.
     * `sourceCallId` finds the step that asked for it, so the row links to that message.
     */
    create(i: { projectId: string; kind: MemoryKind; text: string; origin: "user" | "agent"; kept: boolean; sourceTaskId?: string | null; sourceCallId?: string }): Memory {
      if (!store.project(i.projectId)) throw new Invalid("No such project.");
      const text = clean(i.text);
      const same = store.memoryWithText(text, i.projectId);
      if (same) {
        if (i.kept) store.keepMemory(same.id);
        return store.memory(same.id)!;
      }
      // A source task deleted since leaves the memory unlinked.
      const taskId = i.sourceTaskId && store.task(i.sourceTaskId) ? i.sourceTaskId : null;
      const seq = taskId && i.sourceCallId ? store.events(taskId).find((e) => e.type === "message.assistant" && e.data.toolCalls.some((c) => c.callId === i.sourceCallId))?.seq : null;
      return store.createMemory({ projectId: i.projectId, kind: i.kind, text, origin: i.origin, kept: i.kept, sourceTaskId: taskId, sourceSeq: seq ?? null });
    },

    /** Changes a memory's words, kind or project; whether it is kept, and where it came from, stay. */
    edit(n: Memory, i: { projectId?: string; kind: MemoryKind; text: string }) {
      const projectId = i.projectId ?? n.projectId;
      if (!store.project(projectId)) throw new Invalid("No such project.");
      const text = clean(i.text);
      const same = store.memoryWithText(text, projectId);
      if (same && same.id !== n.id) throw new Invalid("There is already a memory that says this.");
      store.updateMemory(n.id, { projectId, kind: i.kind, text });
    },

    /** Keeps suggestions or deletes memories; ids that are gone or already kept are skipped. Returns how many changed. */
    bulk: (action: MemoryBulkAction, ids: string[]): number => store.tx(() => ids.filter((id) => (action === "keep" ? store.keepMemory(id) : store.deleteMemory(id))).length),

    /** Each goes on alone, so one whose words the project already has leaves the rest moved. */
    move(ids: string[], projectId: string): BulkResult {
      const found = ids.flatMap((id) => store.memory(id) ?? []);
      const failed: BulkResult["failed"] = [];
      for (const n of found)
        try {
          memories.edit(n, { ...n, projectId });
        } catch (e) {
          if (!(e instanceof Invalid)) throw e;
          failed.push({ name: `“${n.text}”`, error: e.message });
        }
      return { count: found.length - failed.length, failed };
    },

    get: (id: string) => store.memory(id),
    remove: (id: string) => store.deleteMemory(id),

    /** Kept memories in every project: those matching `query`, this project's and Uncategorized's first, or all; each with its project's name unless every task loads it. */
    find(query: string | undefined, projectId: string): (Memory & { project: string | null })[] {
      const names = new Map(store.projects().map((p) => [p.id, p.id === UNCATEGORIZED ? null : p.name]));
      const found = query?.trim() ? store.searchMemories(query, scope(projectId)) : store.projectMemories([...names.keys()]);
      return found.map((n) => ({ ...n, project: names.get(n.projectId) ?? null }));
    },

    /** Memories saved by these tasks' calls. */
    from: (taskIds: string[]) => store.memoriesFrom(taskIds),
  };
  return memories;
}
