// Notes the user kept, rendered into a task's prefix within a token budget, and searched on demand.
import { estimateTokens, NOTE_CHARS, type BulkResult, type LoadedNote, type NotesState, type NoteBulkAction, type NoteKind, type NoteSummary } from "@cortex/shared";
import { HOME_PROJECT, type Note, type Store } from "../store/index.ts";

export type Notes = ReturnType<typeof createNotes>;

export class Invalid extends Error {}

export { NOTE_CHARS };
export type Rendered = { text: string; loaded: LoadedNote[]; more: number; tokens: number; budget: number };

const HEAD = "Notes the user kept. Instructions are standing orders. Use a fact only when it bears on the task; it may be out of date.";
const line = (n: Pick<Note, "text">) => `- ${n.text.replace(/\s+/g, " ").trim()}`;

/** Instructions first, then the newest facts, while they fit in `budget` estimated tokens; the rest are named as a count to search. */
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
  const text = [HEAD, ...part("instruction", "Instructions"), ...part("fact", "Facts"), ...(more ? [`${more} more ${more === 1 ? "note" : "notes"}: use search_notes.`] : [])].join("\n");
  return { text, loaded, more, tokens: estimateTokens(text), budget };
}

const clean = (text: string) => {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) throw new Invalid("Write the note.");
  if (t.length > NOTE_CHARS) throw new Invalid(`A note is at most ${NOTE_CHARS} characters (this one is ${t.length}). Keep detail in a file.`);
  return t;
};

/** `maxTokens`: the budget from Settings, Limits. */
export function createNotes(o: { store: Store; maxTokens: () => number }) {
  const { store } = o;
  const scope = (projectId: string) => [...new Set([HOME_PROJECT, projectId])];
  const summary = (n: Note): NoteSummary => ({ ...n, tokens: estimateTokens(line(n)) });

  const notes = {
    /** What a task in this project loads: Home's notes and the project's own. */
    render: (projectId: string): Rendered => renderNotes(store.projectNotes(scope(projectId)), o.maxTokens()),

    state(projectId: string): NotesState {
      const r = notes.render(projectId);
      return {
        projectId,
        notes: store.projectNotes([projectId]).map(summary),
        suggested: store.suggestedNotes().map(summary),
        loaded: { tokens: r.tokens, budget: r.budget, notes: r.loaded.length, more: r.more },
      };
    },

    /**
     * `kept` false saves a suggestion no task loads until the user keeps it; the same text in scope returns the note already there.
     * `sourceCallId` finds the step that asked for it, so the row links to that message.
     */
    create(i: { projectId: string; kind: NoteKind; text: string; origin: "user" | "agent"; kept: boolean; sourceTaskId?: string | null; sourceCallId?: string }): Note {
      if (!store.project(i.projectId)) throw new Invalid("No such project.");
      const text = clean(i.text);
      const same = store.noteWithText(text, i.projectId);
      if (same) {
        if (i.kept) store.keepNote(same.id);
        return store.note(same.id)!;
      }
      // A source task deleted since leaves the note unlinked.
      const taskId = i.sourceTaskId && store.task(i.sourceTaskId) ? i.sourceTaskId : null;
      const seq = taskId && i.sourceCallId ? store.events(taskId).find((e) => e.type === "message.assistant" && e.data.toolCalls.some((c) => c.callId === i.sourceCallId))?.seq : null;
      return store.createNote({ projectId: i.projectId, kind: i.kind, text, origin: i.origin, kept: i.kept, sourceTaskId: taskId, sourceSeq: seq ?? null });
    },

    /** Changes a note's words, kind or project; whether it is kept, and where it came from, stay. */
    edit(n: Note, i: { projectId?: string; kind: NoteKind; text: string }) {
      const projectId = i.projectId ?? n.projectId;
      if (!store.project(projectId)) throw new Invalid("No such project.");
      const text = clean(i.text);
      const same = store.noteWithText(text, projectId);
      if (same && same.id !== n.id) throw new Invalid("There is already a note that says this.");
      store.updateNote(n.id, { projectId, kind: i.kind, text });
    },

    /** Keeps suggestions or deletes notes; ids that are gone or already kept are skipped. Returns how many changed. */
    bulk: (action: NoteBulkAction, ids: string[]): number => store.tx(() => ids.filter((id) => (action === "keep" ? store.keepNote(id) : store.deleteNote(id))).length),

    /** Each goes on alone, so one whose words the project already has leaves the rest moved. */
    move(ids: string[], projectId: string): BulkResult {
      const found = ids.flatMap((id) => store.note(id) ?? []);
      const failed: BulkResult["failed"] = [];
      for (const n of found)
        try {
          notes.edit(n, { ...n, projectId });
        } catch (e) {
          if (!(e instanceof Invalid)) throw e;
          failed.push({ name: `“${n.text}”`, error: e.message });
        }
      return { count: found.length - failed.length, failed };
    },

    get: (id: string) => store.note(id),
    remove: (id: string) => store.deleteNote(id),

    /** Kept notes in every project: those matching `query`, this project's and Home's first, or all; each with its project's name unless every task loads it. */
    find(query: string | undefined, projectId: string): (Note & { project: string | null })[] {
      const names = new Map(store.projects().map((p) => [p.id, p.isHome ? null : p.name]));
      const found = query?.trim() ? store.searchNotes(query, scope(projectId)) : store.projectNotes([...names.keys()]);
      return found.map((n) => ({ ...n, project: names.get(n.projectId) ?? null }));
    },

    /** Notes saved by these tasks' calls. */
    from: (taskIds: string[]) => store.notesFrom(taskIds),
  };
  return notes;
}
