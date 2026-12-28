// One saved or suggested memory, and the form that adds or edits one.
import { useState } from "react";
import { Link } from "react-router";
import { useMutation } from "@tanstack/react-query";
import { Check, Pencil, Trash2 } from "lucide-react";
import { UNCATEGORIZED, MEMORY_CHARS, type MemoryKind, type MemorySummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { ago } from "../lib/format.ts";
import { MEMORIES_IN_ALL, useProjects } from "../lib/ownership.ts";
import { refresh } from "../lib/queries.ts";
import type { Selection } from "../lib/selection.ts";
import { Confirm } from "./Confirm.tsx";
import { Button, Field, FormActions, IconButton, Row, Select, TextInput } from "./Form.tsx";
import { ProjectPicker } from "./ProjectPicker.tsx";
import { SelectBox, selectedRow } from "./SelectionBar.tsx";
import { useToast } from "./Toaster.tsx";

/** Where memories load: every task or one project's. */
export const MemoryScope = (o: { id?: string; label?: string; value: string; onChange: (projectId: string) => void }) => (
  <ProjectPicker {...o} projects={useProjects().data ?? []} uncategorized={MEMORIES_IN_ALL} />
);

/** A suggestion has Keep, and names where it would load, since suggestions of every project are listed together. `within`: the task whose page shows it, which then goes unnamed. */
export function MemoryRow({ n, within, onEdit, selection }: { n: MemorySummary; within?: string; onEdit: () => void; selection?: Selection }) {
  const toast = useToast();
  const project = useProjects().data?.find((p) => p.id === n.projectId);
  const keep = useMutation({ mutationFn: () => api.bulkMemories("keep", [n.id]), onSuccess: () => refresh("memory"), onError: toast.failed("Not kept") });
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
            <IconButton icon={Pencil} label="Edit memory" onClick={onEdit} />
            <IconButton icon={Trash2} label="Delete memory" className="text-fail" onClick={() => setConfirm(true)} />
          </>
        )
      }
    >
      <p className="text-3 break-words text-ink">{n.text}</p>
      <p className="mt-0.5 text-2 text-ink-3 first-letter:uppercase">
        {n.kind}
        {!n.keptAt && project ? ` · for ${project.id === UNCATEGORIZED ? "every task" : project.name}` : ""} · about {n.tokens} tokens · {n.origin === "agent" ? "saved " : "added "}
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
        title="Delete memory"
        path={n.text}
        detail={n.keptAt ? "Later tasks stop loading it." : "No task loads it."}
        action="Delete"
        onConfirm={async () => {
          await api.deleteMemory(n.id);
          await refresh("memory");
        }}
      />
    </Row>
  );
}

/** Adds a memory to the project, or edits `memory`, its project too. */
export function MemoryForm({ projectId: initial, memory, onClose }: { projectId: string; memory?: MemorySummary; onClose: () => void }) {
  const [kind, setKind] = useState<MemoryKind>(memory?.kind ?? "instruction");
  const [text, setText] = useState(memory?.text ?? "");
  const projects = useProjects().data ?? [];
  const [projectId, setProjectId] = useState(memory?.projectId ?? initial);
  const save = useMutation({
    mutationFn: () => (memory ? api.editMemory(memory.id, { projectId, kind, text }) : api.addMemory({ projectId, kind, text })),
    onSuccess: async () => {
      await refresh("memory");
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
            onChange={(v) => setKind(v as MemoryKind)}
            options={[
              { value: "instruction", label: "Instruction", detail: "How Cortex should work, e.g. reply in short paragraphs." },
              { value: "fact", label: "Fact", detail: "Something true about you or your work." },
            ]}
          />
        )}
      </Field>
      <Field label="Memory" error={save.error} hint={`${text.length} / ${MEMORY_CHARS}`}>
        {(id, d) => (
          <TextInput
            id={id}
            aria-describedby={d}
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={MEMORY_CHARS}
            placeholder={kind === "instruction" ? "Reply in short paragraphs" : "My team ships on Thursdays"}
            invalid={!!save.error}
          />
        )}
      </Field>
      {projects.length > 1 && <Field label="Loads in">{(id) => <MemoryScope id={id} value={projectId} onChange={setProjectId} />}</Field>}
      <FormActions submit={memory ? "Save" : "Add memory"} busy={memory ? "Saving" : "Adding"} pending={save.isPending} disabled={!text.trim()} onCancel={onClose} />
    </form>
  );
}
