// Notes: what tasks suggested, and each scope's kept ones with how much of every task's prefix they take, acted on one at a time or selected together.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, FolderInput, Plus } from "lucide-react";
import { HOME_PROJECT, type NotesState, type NoteSummary } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { useProjects } from "../../lib/ownership.ts";
import { useSelection } from "../../lib/selection.ts";
import { BulkAction, BulkButton, BulkDelete, useBulk } from "../../components/BulkActions.tsx";
import { Button, Dialog } from "../../components/Form.tsx";
import { MoveDialog } from "../../components/MoveDialog.tsx";
import { NoteForm, NoteRow, NoteScope } from "../../components/Notes.tsx";
import { Empty, LoadState, SectionTitle } from "../../components/Page.tsx";
import { SelectionBar, SelectToggle } from "../../components/SelectionBar.tsx";

const keep = (ids: string[]) => api.bulkNotes("keep", ids);
const idsOf = (list: NoteSummary[]) => list.map((n) => n.id);

/** "Loaded into every task: about 410 / 1500 tokens", with a bar; counts are estimates. */
function Meter({ loaded, into }: { loaded: NotesState["loaded"]; into: string }) {
  const share = Math.min(1, loaded.tokens / loaded.budget);
  return (
    <div className="grid gap-1.5">
      <p className="text-2 text-ink-2">
        Loaded into {into}:{" "}
        <span className="font-mono text-1 text-ink tabular-nums">
          about {loaded.tokens} / {loaded.budget} tokens
        </span>
        {loaded.more > 0 && <span className="text-ink-3"> · {loaded.more} more found by search</span>}
      </p>
      {/* biome-ignore lint/a11y/useSemanticElements: <meter> cannot take the bar styling */}
      <div role="meter" aria-label="Notes loaded" aria-valuemin={0} aria-valuemax={loaded.budget} aria-valuenow={loaded.tokens} className="h-1.5 overflow-hidden rounded-full bg-paper-sunk">
        <div className="h-full rounded-full bg-ink transition-[width] duration-[var(--dur-base)]" style={{ width: `${share * 100}%` }} />
      </div>
    </div>
  );
}

export function Notes() {
  const projects = useProjects();
  const [projectId, setProjectId] = useState(HOME_PROJECT);
  const notes = useQuery({ queryKey: ["notes", projectId], queryFn: () => api.notes(projectId) });
  const [form, setForm] = useState<{ note?: NoteSummary } | null>(null);
  // Null while every task's notes are shown.
  const own = projects.data?.find((p) => p.id === projectId && !p.isHome);
  const suggested = notes.data?.suggested ?? [];
  const list = [...suggested, ...(notes.data?.notes ?? [])];
  const selection = useSelection(idsOf(list));
  const bulk = useBulk({ noun: "note", changes: "note", selection });
  const picked = list.filter((n) => selection.has(n.id));
  const [moving, setMoving] = useState(false);

  return (
    <div>
      {((projects.data?.length ?? 0) > 1 || list.length > 1) && (
        <div className="mb-5 flex items-center gap-3">
          {(projects.data?.length ?? 0) > 1 && (
            <div className="w-56 min-w-0">
              <NoteScope label="Scope" value={projectId} onChange={setProjectId} />
            </div>
          )}
          {list.length > 1 && (
            <div className="ml-auto">
              <SelectToggle selection={selection} />
            </div>
          )}
        </div>
      )}
      <SelectionBar all={idsOf(list)} selection={selection} noun="note">
        <BulkAction bulk={bulk} icon={Check} label="Keep" done="Kept" ids={idsOf(picked.filter((n) => !n.keptAt))} run={keep} />
        {picked.length > 0 && <BulkButton icon={FolderInput} label="Move to" disabled={bulk.act.isPending} onClick={() => setMoving(true)} />}
        <BulkDelete bulk={bulk} picked={picked.map((n) => ({ id: n.id, name: `“${n.text}”` }))} run={(ids) => api.bulkNotes("delete", ids)} detail="Tasks stop loading them." />
        <MoveDialog noun="note" items={picked} open={moving} onOpenChange={setMoving} onMoved={() => selection.setOn(false)} />
      </SelectionBar>
      {suggested.length > 0 && (
        <section aria-label="Suggested notes" className="mb-6">
          <SectionTitle
            aside={
              suggested.length > 1 &&
              (selection.on ? (
                <Button size="sm" onClick={() => selection.set(idsOf(suggested))}>
                  Select all
                </Button>
              ) : (
                <BulkAction bulk={bulk} icon={Check} label="Keep all" done="Kept" ids={idsOf(suggested)} run={keep} />
              ))
            }
          >{`Suggested · ${suggested.length}`}</SectionTitle>
          <p className="mb-2 text-2 text-ink-3">Tasks load a note once you keep it.</p>
          {suggested.map((n) => (
            <NoteRow key={n.id} n={n} onEdit={() => setForm({ note: n })} selection={selection} />
          ))}
        </section>
      )}
      <SectionTitle
        aside={
          <Button size="sm" onClick={() => setForm({})}>
            <Plus size={14} strokeWidth={1.75} aria-hidden /> Add note
          </Button>
        }
      >{`Notes${notes.data ? ` · ${notes.data.notes.length}` : ""}`}</SectionTitle>
      {own && <p className="mb-2 text-2 text-ink-3">Tasks in {own.name} load these and every task&apos;s notes. Others can search for them.</p>}
      {notes.data && (
        <div className="mb-3">
          <Meter loaded={notes.data.loaded} into={own ? `each task in ${own.name}` : "every task"} />
        </div>
      )}
      <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)} title={form?.note ? "Edit note" : "Add a note"}>
        {form && <NoteForm projectId={projectId} note={form.note} onClose={() => setForm(null)} />}
      </Dialog>
      <LoadState of={notes} />
      {notes.data?.notes.length === 0 && <Empty title="No notes" detail="Add one, or keep one a task suggests." />}
      {notes.data?.notes.map((n) => (
        <NoteRow key={n.id} n={n} onEdit={() => setForm({ note: n })} selection={selection} />
      ))}
    </div>
  );
}
