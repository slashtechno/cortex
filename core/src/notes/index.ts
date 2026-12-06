// Memory: notes the user approved, rendered into a task's prefix within a token budget, and searched on demand.
import type { LoadedNote, MemoryState, NoteKind, NoteSummary } from "@cortex/shared";
import type { Note, Store } from "../store/index.ts";

export type Notes = ReturnType<typeof createNotes>;

export class Invalid extends Error {}

export const NOTE_CHARS = 300;
const SHARE = 0.06;
const MIN_TOKENS = 250;
const MAX_TOKENS = 1500;

/** A rough count: about four characters a token for English text. No tokenizer is in the lockfile, and the budget only needs the scale. */
export const tokens = (text: string) => Math.ceil(text.length / 4);

/** 6% of the model's context window, from 250 to 1,500 tokens. */
export const noteBudget = (contextWindow: number) => Math.min(MAX_TOKENS, Math.max(MIN_TOKENS, Math.round(contextWindow * SHARE)));

export type Rendered = { text: string; loaded: LoadedNote[]; more: number; tokens: number; budget: number };

const HEAD = "Memory: notes the user approved. Instructions are standing orders; facts may be out of date.";
const line = (n: Pick<Note, "text">) => `- ${n.text.replace(/\s+/g, " ").trim()}`;

/** Instructions first, then the newest facts, while they fit; the rest are named as a count to search. */
export function renderNotes(notes: Note[], budget: number): Rendered {
  const loaded: LoadedNote[] = [];
  let used = tokens(HEAD) + 8;
  let more = 0;
  for (const n of notes) {
    const cost = tokens(line(n)) + 1;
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
  return { text, loaded, more, tokens: tokens(text), budget };
}

const clean = (text: string) => {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) throw new Invalid("Write the note.");
  if (t.length > NOTE_CHARS) throw new Invalid(`A note is at most ${NOTE_CHARS} characters (this one is ${t.length}). Keep detail in a file.`);
  return t;
};

export function createNotes(o: { store: Store }) {
  const { store } = o;
  const scope = (projectId: string) => [...new Set(["p_home", projectId])];
  const summary = (n: Note): NoteSummary => ({ ...n, tokens: tokens(line(n)) });

  const notes = {
    /** What a task in this project loads: Home's notes and the project's own. */
    render: (projectId: string, contextWindow: number): Rendered => renderNotes(store.activeNotes(scope(projectId)), noteBudget(contextWindow)),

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
