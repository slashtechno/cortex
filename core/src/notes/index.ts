// Memory: notes the user approved, rendered into a task's prefix within a token budget, and searched on demand.
import { estimateTokens, NOTE_CHARS, type LoadedNote, type MemoryState, type NoteKind, type NoteSummary } from "@cortex/shared";
import type { Note, Store } from "../store/index.ts";

export type Notes = ReturnType<typeof createNotes>;

export class Invalid extends Error {}

export { NOTE_CHARS };
// Notes take at most this share of a small window, and never less than a few notes' worth.
const SHARE = 0.06;
const MIN_TOKENS = 250;

/** 6% of the model's context window, at least 250 tokens and at most `max` (Settings, Limits). Estimated: the prefix is built before any request counts it. */
export const noteBudget = (contextWindow: number, max: number) => Math.min(max, Math.max(MIN_TOKENS, Math.round(contextWindow * SHARE)));

export type Rendered = { text: string; loaded: LoadedNote[]; more: number; tokens: number; budget: number };

const HEAD = "Memory: notes the user approved. Instructions are standing orders; facts may be out of date.";
const line = (n: Pick<Note, "text">) => `- ${n.text.replace(/\s+/g, " ").trim()}`;

/** Instructions first, then the newest facts, while they fit; the rest are named as a count to search. */
export function renderNotes(notes: Note[], budget: number): Rendered {
  const loaded: LoadedNote[] = [];
  let used = estimateTokens(HEAD) + 8;
  let more = 0;
  for (const n of notes) {
    const cost = estimateTokens(line(n)) + 1;
    if (more || used + cost > budget) {
      more++;
      continue;
    }
    used += cost;
    loaded.push({ id: n.id, kind: n.kind, text: n.text });
  }
  if (!loaded.length && !more) return { text: "", loaded, more, tokens: 0, budget };
  const part = (kind: NoteKind, title: string) => {
    const xs = loaded.filter((n) => n.kind === kind);
    return xs.length ? [`${title}:`, ...xs.map(line)] : [];
  };
  const text = [HEAD, ...part("instruction", "Instructions"), ...part("fact", "Facts"), ...(more ? [`${more} more ${more === 1 ? "note" : "notes"}: use memory_search.`] : [])].join("\n");
  return { text, loaded, more, tokens: estimateTokens(text), budget };
}

const clean = (text: string) => {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) throw new Invalid("Write the note.");
  if (t.length > NOTE_CHARS) throw new Invalid(`A note is at most ${NOTE_CHARS} characters (this one is ${t.length}). Keep detail in a file.`);
  return t;
};

/** `maxTokens`: the budget's ceiling from Settings, Limits. */
export function createNotes(o: { store: Store; maxTokens: () => number }) {
  const { store } = o;
  const scope = (projectId: string) => [...new Set(["p_home", projectId])];
  const summary = (n: Note): NoteSummary => ({ ...n, tokens: estimateTokens(line(n)) });

  const notes = {
    /** What a task in this project loads: Home's notes and the project's own. */
    render: (projectId: string, contextWindow: number): Rendered => renderNotes(store.activeNotes(scope(projectId)), noteBudget(contextWindow, o.maxTokens())),

    state(projectId: string, contextWindow: number): MemoryState {
      const r = notes.render(projectId, contextWindow);
      return {
        projectId,
        notes: store.activeNotes([projectId]).map(summary),
        archived: store.archivedNotes(projectId).map(summary),
        loaded: { tokens: r.tokens, budget: r.budget, notes: r.loaded.length, more: r.more },
      };
    },

    /** `sourceCallId` finds the step that asked for it, so the row links to that message. */
    create(i: { projectId: string; kind: NoteKind; text: string; origin: "user" | "agent"; sourceTaskId?: string; sourceCallId?: string }): Note {
      if (!store.project(i.projectId)) throw new Invalid("No such project.");
      const seq =
        i.sourceTaskId && i.sourceCallId ? store.events(i.sourceTaskId).find((e) => e.type === "message.assistant" && e.data.toolCalls.some((c) => c.callId === i.sourceCallId))?.seq : undefined;
      return store.createNote({ projectId: i.projectId, kind: i.kind, text: clean(i.text), origin: i.origin, sourceTaskId: i.sourceTaskId ?? null, sourceSeq: seq ?? null });
    },

    archive: (id: string) => store.setNoteArchived(id, true),
    restore: (id: string) => store.setNoteArchived(id, false),
    /** Only an archived note can be deleted for good. */
    remove(id: string): boolean {
      const n = store.note(id);
      if (n && !n.archivedAt) throw new Invalid("Archive the note before deleting it.");
      return store.deleteNote(id);
    },

    search: (query: string, projectId: string, limit?: number) => store.searchNotes(query, scope(projectId), limit),

    /** Active notes saved by these tasks' calls. */
    from: (taskIds: string[]) => store.notesFrom(taskIds),
  };
  return notes;
}
