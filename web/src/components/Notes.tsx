// One saved or suggested note, and the form that adds or edits one.
import { useState } from "react";
import { Link } from "react-router";
import { useMutation } from "@tanstack/react-query";
import { Check, Pencil, Trash2 } from "lucide-react";
import { NOTE_CHARS, type NoteKind, type NoteSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { ago } from "../lib/format.ts";
import { NOTES_IN_ALL, useProjects } from "../lib/ownership.ts";
import { refresh } from "../lib/queries.ts";
import type { Selection } from "../lib/selection.ts";
import { Confirm } from "./Confirm.tsx";
import { Button, Field, FormActions, IconButton, Row, Select, TextInput } from "./Form.tsx";
import { ProjectPicker } from "./ProjectPicker.tsx";
import { SelectBox, selectedRow } from "./SelectionBar.tsx";
import { useToast } from "./Toaster.tsx";

/** Where notes load: every task or one project's. */
export const NoteScope = (o: { id?: string; label?: string; value: string; onChange: (projectId: string) => void }) => <ProjectPicker {...o} projects={useProjects().data ?? []} none={NOTES_IN_ALL} />;

/** A suggestion has Keep, and names where it would load, since suggestions of every project are listed together. `within`: the task whose page shows it, which then goes unnamed. */
export function NoteRow({ n, within, onEdit, selection }: { n: NoteSummary; within?: string; onEdit: () => void; selection?: Selection }) {
  const toast = useToast();
  const project = useProjects().data?.find((p) => p.id === n.projectId);
  const keep = useMutation({ mutationFn: () => api.bulkNotes("keep", [n.id]), onSuccess: () => refresh("note"), onError: toast.failed("Not kept") });
  const [confirm, setConfirm] = useState(false);
  return (
    <Row
      className={cn(selection?.has(n.id) && selectedRow)}
      lead={selection && <SelectBox selection={selection} id={n.id} name={n.text} />}
      aside={
        !selection?.on && (
          <>
            {!n.keptAt && (
              <Button size="sm" disabled={keep.isPending} onClick={() => keep.mutate()}>
                <Check size={14} strokeWidth={1.75} aria-hidden /> Keep
              </Button>
            )}
            <IconButton icon={Pencil} label="Edit note" onClick={onEdit} />
            <IconButton icon={Trash2} label="Delete note" className="text-fail" onClick={() => setConfirm(true)} />
          </>
        )
      }
    >
      <p className="text-3 break-words text-ink">{n.text}</p>
      <p className="mt-0.5 text-2 text-ink-3 first-letter:uppercase">
        {n.kind}
        {!n.keptAt && project ? ` · for ${project.isHome ? "every task" : project.name}` : ""} · about {n.tokens} tokens · {n.origin === "agent" ? "saved " : "added "}
        {n.sourceTaskId && n.sourceTaskId === within ? null : n.sourceTaskId ? (
          <>
            from{" "}
            <Link to={`/t/${n.sourceTaskId}${n.sourceSeq ? `#${n.sourceSeq}` : ""}`} className="underline underline-offset-2 hover:text-ink-2">
              {n.sourceTaskTitle || "a task"}
            </Link>{" "}
            ·
          </>
        ) : n.origin === "agent" ? (
          "from a deleted task ·"
        ) : (
          "here ·"
        )}{" "}
        {ago(n.createdAt)}
      </p>
      <Confirm
        open={confirm}
        onOpenChange={setConfirm}
        title="Delete note"
        path={n.text}
        detail={n.keptAt ? "Later tasks stop loading it." : "No task loads it."}
        action="Delete"
        onConfirm={async () => {
          await api.deleteNote(n.id);
          await refresh("note");
        }}
      />
    </Row>
  );
}

/** Adds a note to the project, or edits `note`, its project too. */
export function NoteForm({ projectId: initial, note, onClose }: { projectId: string; note?: NoteSummary; onClose: () => void }) {
  const [kind, setKind] = useState<NoteKind>(note?.kind ?? "instruction");
  const [text, setText] = useState(note?.text ?? "");
  const projects = useProjects().data ?? [];
  const [projectId, setProjectId] = useState(note?.projectId ?? initial);
  const save = useMutation({
    mutationFn: () => (note ? api.editNote(note.id, { projectId, kind, text }) : api.addNote({ projectId, kind, text })),
    onSuccess: async () => {
      await refresh("note");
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
      {projects.length > 1 && <Field label="Loads in">{(id) => <NoteScope id={id} value={projectId} onChange={setProjectId} />}</Field>}
      <FormActions submit={note ? "Save" : "Add note"} busy={note ? "Saving" : "Adding"} pending={save.isPending} disabled={!text.trim()} onCancel={onClose} />
    </form>
  );
}
