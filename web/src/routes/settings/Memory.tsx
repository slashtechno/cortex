// Memory: each scope's notes, how much of every task's prefix they take, adding one and deleting one, with Undo.
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { NOTE_CHARS, type MemoryState, type NoteKind, type NoteSummary } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { ago } from "../../lib/format.ts";
import { useProjects } from "../../lib/ownership.ts";
import { Confirm } from "../../components/Confirm.tsx";
import { Button, Dialog, Field, Row, Select, TextInput, errorText, FormError } from "../../components/Form.tsx";
import { ProjectPicker } from "../../components/ProjectPicker.tsx";
import { Empty, SectionTitle } from "../../components/Page.tsx";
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

function NoteRow({ n, onDelete }: { n: NoteSummary; onDelete: (n: NoteSummary) => Promise<void> }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <Row
      aside={
        <Button variant="quiet" onClick={() => setConfirm(true)}>
          <Trash2 size={14} strokeWidth={1.75} aria-hidden /> Delete
        </Button>
      }
    >
      <p className="text-3 break-words text-ink">{n.text}</p>
      <p className="mt-0.5 text-2 text-ink-3 first-letter:uppercase">
        {n.kind} · about {n.tokens} tokens · {n.origin === "agent" ? "saved from " : "added "}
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
      <Confirm open={confirm} onOpenChange={setConfirm} title={`Delete ${n.kind}`} path={n.text} detail="Later tasks stop loading it." action="Delete" onConfirm={() => onDelete(n)} />
    </Row>
  );
}

export function Memory() {
  const projects = useProjects();
  const [projectId, setProjectId] = useState("p_home");
  const qc = useQueryClient();
  const toast = useToast();
  const memory = useQuery({ queryKey: ["memory", projectId], queryFn: () => api.memory(projectId) });
  const [kind, setKind] = useState<NoteKind>("instruction");
  const [text, setText] = useState("");
  const [adding, setAdding] = useState(false);
  const addNote = useMutation({
    mutationFn: () => api.addNote({ projectId, kind, text }),
    onSuccess: (m) => (qc.setQueryData(["memory", projectId], m), setText(""), setAdding(false)),
  });
  const project = projects.data?.find((p) => p.id === projectId);

  async function remove(n: NoteSummary) {
    qc.setQueryData(["memory", n.projectId], await api.deleteNote(n.id));
    toast.add({
      title: "Note deleted",
      actionProps: {
        children: "Undo",
        onClick: () =>
          void api.addNote({ projectId: n.projectId, kind: n.kind, text: n.text, origin: n.origin, sourceTaskId: n.sourceTaskId, sourceSeq: n.sourceSeq }).then(
            (m) => qc.setQueryData(["memory", n.projectId], m),
            (e) => toast.add({ title: "The note was not restored", description: errorText(e), type: "error" }),
          ),
      },
    });
  }

  function add(e: FormEvent) {
    e.preventDefault();
    addNote.mutate();
  }

  return (
    <div>
      {(projects.data?.length ?? 0) > 1 && (
        <div className="mb-5 w-56">
          <ProjectPicker label="Scope" value={projectId} onChange={setProjectId} projects={projects.data!} detail={(p) => (p.isHome ? "Loaded by every task" : undefined)} />
        </div>
      )}
      <FormError error={memory.error} />
      <SectionTitle
        aside={
          <Button onClick={() => setAdding(true)}>
            <Plus size={14} strokeWidth={1.75} aria-hidden /> Add note
          </Button>
        }
      >{`Notes${memory.data ? ` · ${memory.data.notes.length}` : ""}`}</SectionTitle>
      {project && !project.isHome && <p className="mb-2 text-2 text-ink-3">Tasks in {project.name} load these and General&apos;s notes.</p>}
      {!!memory.data?.notes.length && (
        <div className="mb-3">
          <Meter loaded={memory.data.loaded} />
        </div>
      )}
      <Dialog open={adding} onOpenChange={setAdding} title="Add a note">
        <form onSubmit={add} className="grid gap-3">
          <Field label="Kind">
            {(id) => (
              <Select
                id={id}
                value={kind}
                onChange={(v) => setKind(v as NoteKind)}
                groups={[
                  {
                    label: "",
                    options: [
                      { value: "instruction", label: "Instruction", detail: "How Cortex should work, e.g. reply in short paragraphs." },
                      { value: "fact", label: "Fact", detail: "Something true about you or your work." },
                    ],
                  },
                ]}
              />
            )}
          </Field>
          <Field label="Note" error={addNote.error} hint={`${text.length} / ${NOTE_CHARS}`}>
            {(id, d) => (
              <TextInput
                id={id}
                aria-describedby={d}
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={NOTE_CHARS}
                required
                placeholder={kind === "instruction" ? "Reply in short paragraphs" : "My team ships on Thursdays"}
                invalid={!!addNote.error}
              />
            )}
          </Field>
          <div>
            <Button variant="primary" type="submit" disabled={addNote.isPending}>
              Add note
            </Button>
          </div>
        </form>
      </Dialog>
      {memory.data && !memory.data.notes.length && <Empty title="No notes" detail="Add one, or approve one a task suggests." />}
      {memory.data?.notes.map((n) => (
        <NoteRow key={n.id} n={n} onDelete={remove} />
      ))}
    </div>
  );
}
