// Memory: what tasks suggested, to keep or delete; each scope's notes, how much of every task's prefix they take, adding, editing and deleting one.
import { useState } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Pencil, Plus, Trash2 } from "lucide-react";
import { NOTE_CHARS, type MemoryState, type NoteKind, type NoteSummary } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { ago } from "../../lib/format.ts";
import { projectLabel, useProjects } from "../../lib/ownership.ts";
import { Confirm } from "../../components/Confirm.tsx";
import { Button, Dialog, Field, FormActions, IconButton, Row, Select, TextInput } from "../../components/Form.tsx";
import { ProjectPicker } from "../../components/ProjectPicker.tsx";
import { Empty, LoadState, SectionTitle } from "../../components/Page.tsx";
import { useToast } from "../../components/Toaster.tsx";

/** "Loaded into every task: about 410 / 500 tokens", with a bar; counts are estimates. */
function Meter({ loaded }: { loaded: MemoryState["loaded"] }) {
  const share = Math.min(1, loaded.tokens / loaded.budget);
  return (
    <div className="grid gap-1.5">
      <p className="text-2 text-ink-2">
        Loaded into every task:{" "}
        <span className="font-mono text-1 text-ink tabular-nums">
          about {loaded.tokens} / {loaded.budget} tokens
        </span>
        {loaded.more > 0 && <span className="text-ink-3"> · {loaded.more} more found by search</span>}
      </p>
      {/* biome-ignore lint/a11y/useSemanticElements: <meter> cannot take the bar styling */}
      <div role="meter" aria-label="Memory loaded" aria-valuemin={0} aria-valuemax={loaded.budget} aria-valuenow={loaded.tokens} className="h-1.5 overflow-hidden rounded-full bg-paper-sunk">
        <div className="h-full rounded-full bg-ink transition-[width] duration-[var(--dur-base)]" style={{ width: `${share * 100}%` }} />
      </div>
    </div>
  );
}

/** `scope`: the project it loads in, named on a suggestion, which lists every project's; `onKeep` makes it a suggestion's row. */
function NoteRow({
  n,
  scope,
  onKeep,
  keeping,
  onEdit,
  onDelete,
}: {
  n: NoteSummary;
  scope?: string;
  onKeep?: () => void;
  keeping?: boolean;
  onEdit: () => void;
  onDelete: (n: NoteSummary) => Promise<void>;
}) {
  const [confirm, setConfirm] = useState(false);
  return (
    <Row
      aside={
        <>
          {onKeep && (
            <Button size="sm" disabled={keeping} onClick={onKeep}>
              <Check size={14} strokeWidth={1.75} aria-hidden /> Keep
            </Button>
          )}
          <IconButton icon={Pencil} label="Edit note" onClick={onEdit} />
          <IconButton icon={Trash2} label="Delete note" className="text-fail" onClick={() => setConfirm(true)} />
        </>
      }
    >
      <p className="text-3 break-words text-ink">{n.text}</p>
      <p className="mt-0.5 text-2 text-ink-3 first-letter:uppercase">
        {n.kind}
        {scope ? ` · ${scope}` : ""} · about {n.tokens} tokens · {n.origin === "agent" ? "saved from " : "added "}
        {n.sourceTaskId ? (
          <Link to={`/t/${n.sourceTaskId}${n.sourceSeq ? `#${n.sourceSeq}` : ""}`} className="underline underline-offset-2 hover:text-ink-2">
            {n.sourceTaskTitle || "a task"}
          </Link>
        ) : n.origin === "agent" ? (
          "a deleted task"
        ) : (
          "here"
        )}{" "}
        · {ago(n.createdAt)}
      </p>
      <Confirm
        open={confirm}
        onOpenChange={setConfirm}
        title="Delete note"
        path={n.text}
        detail={n.keptAt ? "Later tasks stop loading it." : "No task loads it."}
        action="Delete"
        onConfirm={() => onDelete(n)}
      />
    </Row>
  );
}

/** Adds a note to the project, or edits `note`. */
function NoteForm({ projectId, note, onClose }: { projectId: string; note?: NoteSummary; onClose: () => void }) {
  const qc = useQueryClient();
  const [kind, setKind] = useState<NoteKind>(note?.kind ?? "instruction");
  const [text, setText] = useState(note?.text ?? "");
  const save = useMutation({
    mutationFn: () => (note ? api.editNote(note.id, { kind, text }) : api.addNote({ projectId, kind, text })),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["memory"] });
      onClose();
    },
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
      className="grid gap-4"
    >
      <Field label="Kind">
        {(id) => (
          <Select
            id={id}
            value={kind}
            onChange={(v) => setKind(v as NoteKind)}
            options={[
              { value: "instruction", label: "Instruction", detail: "How Cortex should work, e.g. reply in short paragraphs." },
              { value: "fact", label: "Fact", detail: "Something true about you or your work." },
            ]}
          />
        )}
      </Field>
      <Field label="Note" error={save.error} hint={`${text.length} / ${NOTE_CHARS}`}>
        {(id, d) => (
          <TextInput
            id={id}
            aria-describedby={d}
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={NOTE_CHARS}
            placeholder={kind === "instruction" ? "Reply in short paragraphs" : "My team ships on Thursdays"}
            invalid={!!save.error}
          />
        )}
      </Field>
      <FormActions submit={note ? "Save" : "Add note"} busy={note ? "Saving" : "Adding"} pending={save.isPending} disabled={!text.trim()} onCancel={onClose} />
    </form>
  );
}

export function Memory() {
  const projects = useProjects();
  const [projectId, setProjectId] = useState("p_home");
  const qc = useQueryClient();
  const toast = useToast();
  const memory = useQuery({ queryKey: ["memory", projectId], queryFn: () => api.memory(projectId) });
  const [form, setForm] = useState<{ note?: NoteSummary } | null>(null);
  const project = projects.data?.find((p) => p.id === projectId);
  const scopeOf = (id: string) => {
    const p = projects.data?.find((x) => x.id === id);
    return p ? projectLabel(p) : undefined;
  };
  const keep = useMutation({
    mutationFn: (ids: string[]) => api.keepNotes(projectId, ids),
    // A kept suggestion may load in another scope than the one shown.
    onSuccess: () => Promise.all(["memory", "needs"].map((key) => qc.invalidateQueries({ queryKey: [key] }))),
    onError: toast.failed("Not kept"),
  });
  const suggested = memory.data?.suggested ?? [];

  async function remove(n: NoteSummary) {
    // A suggestion may be in another scope than the one shown, so every scope's list is read again.
    await api.deleteNote(n.id);
    for (const key of ["memory", "needs"]) void qc.invalidateQueries({ queryKey: [key] });
  }

  return (
    <div>
      {(projects.data?.length ?? 0) > 1 && (
        <div className="mb-5 w-56">
          <ProjectPicker label="Scope" value={projectId} onChange={setProjectId} projects={projects.data!} detail={(p) => (p.isHome ? "Loaded by every task" : undefined)} />
        </div>
      )}
      {suggested.length > 0 && (
        <section aria-label="Suggested notes" className="mb-6">
          <SectionTitle
            aside={
              suggested.length > 1 && (
                <Button size="sm" disabled={keep.isPending} onClick={() => keep.mutate(suggested.map((n) => n.id))}>
                  <Check size={14} strokeWidth={1.75} aria-hidden /> Keep all
                </Button>
              )
            }
          >{`Suggested · ${suggested.length}`}</SectionTitle>
          <p className="mb-2 text-2 text-ink-3">Tasks load a note once you keep it.</p>
          {suggested.map((n) => (
            <NoteRow key={n.id} n={n} scope={scopeOf(n.projectId)} onKeep={() => keep.mutate([n.id])} keeping={keep.isPending} onEdit={() => setForm({ note: n })} onDelete={remove} />
          ))}
        </section>
      )}
      <SectionTitle
        aside={
          <Button size="sm" onClick={() => setForm({})}>
            <Plus size={14} strokeWidth={1.75} aria-hidden /> Add note
          </Button>
        }
      >{`Notes${memory.data ? ` · ${memory.data.notes.length}` : ""}`}</SectionTitle>
      {project && !project.isHome && <p className="mb-2 text-2 text-ink-3">Tasks in {project.name} load these and General&apos;s notes.</p>}
      {memory.data && (
        <div className="mb-3">
          <Meter loaded={memory.data.loaded} />
        </div>
      )}
      <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)} title={form?.note ? "Edit note" : "Add a note"}>
        {form && <NoteForm projectId={projectId} note={form.note} onClose={() => setForm(null)} />}
      </Dialog>
      <LoadState of={memory} />
      {memory.data?.notes.length === 0 && <Empty title="No notes" detail="Add one, or keep one a task suggests." />}
      {memory.data?.notes.map((n) => (
        <NoteRow key={n.id} n={n} onEdit={() => setForm({ note: n })} onDelete={remove} />
      ))}
    </div>
  );
}
