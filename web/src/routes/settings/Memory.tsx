// Memory: each scope's notes, how much of every task's prefix they take, adding one, and archive, restore and delete.
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, Trash2 } from "lucide-react";
import type { MemoryState, NoteKind, NoteSummary } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { ago } from "../../lib/format.ts";
import { useProjects } from "../../lib/ownership.ts";
import { Button, Field, Row, Select, TextInput, errorText } from "../../components/Form.tsx";
import { Empty, SectionTitle } from "../../components/Page.tsx";
import { useToast } from "../../components/Toaster.tsx";

const MAX = 300;

/** "Loaded into every task: 410 / 500 tokens", with a bar. */
export function Meter({ loaded }: { loaded: MemoryState["loaded"] }) {
  const share = Math.min(1, loaded.tokens / loaded.budget);
  return (
    <div className="grid gap-1.5">
      <p className="text-2 text-ink-2">
        Loaded into every task:{" "}
        <span className="font-mono text-1 text-ink tabular-nums">
          {loaded.tokens} / {loaded.budget} tokens
        </span>
        {loaded.more > 0 && <span className="text-ink-3"> · {loaded.more} more found with memory_search</span>}
      </p>
      {/* biome-ignore lint/a11y/useSemanticElements: <meter> cannot take the bar styling */}
      <div role="meter" aria-label="Memory loaded" aria-valuemin={0} aria-valuemax={loaded.budget} aria-valuenow={loaded.tokens} className="h-1.5 overflow-hidden rounded-full bg-paper-sunk">
        <div className="h-full rounded-full bg-ink transition-[width] duration-[var(--dur-base)]" style={{ width: `${share * 100}%` }} />
      </div>
    </div>
  );
}

function NoteRow({ n, onChange }: { n: NoteSummary; onChange: (p: Promise<MemoryState>) => void }) {
  return (
    <Row
      aside={
        n.archivedAt ? (
          <>
            <Button variant="quiet" onClick={() => onChange(api.restoreNote(n.id))}>
              <ArchiveRestore size={14} strokeWidth={1.75} aria-hidden /> Restore
            </Button>
            <Button variant="danger" onClick={() => onChange(api.deleteNote(n.id))}>
              <Trash2 size={14} strokeWidth={1.75} aria-hidden /> Delete
            </Button>
          </>
        ) : (
          <Button variant="quiet" onClick={() => onChange(api.archiveNote(n.id))}>
            <Archive size={14} strokeWidth={1.75} aria-hidden /> Archive
          </Button>
        )
      }
    >
      <p className="text-3 break-words text-ink">{n.text}</p>
      <p className="mt-0.5 font-mono text-1 text-ink-3">
        {n.kind} · {n.tokens} tokens · {n.origin === "agent" ? "saved from " : "added "}
        {n.sourceTaskId ? (
          <Link to={`/t/${n.sourceTaskId}${n.sourceSeq ? `#${n.sourceSeq}` : ""}`} className="underline underline-offset-2 hover:text-ink-2">
            {n.sourceTaskTitle || "a task"}
          </Link>
        ) : n.origin === "agent" ? (
          "a deleted task"
        ) : (
          "here"
        )}{" "}
        · {ago(n.archivedAt ?? n.createdAt)}
      </p>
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
  const [error, setError] = useState<string | null>(null);
  const project = projects.data?.find((p) => p.id === projectId);

  const change = (p: Promise<MemoryState>) =>
    void p.then(
      (m) => qc.setQueryData(["memory", projectId], m),
      (e) => toast.add({ title: "Memory did not change", description: errorText(e), type: "error" }),
    );

  async function add(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      qc.setQueryData(["memory", projectId], await api.addNote(projectId, kind, text));
      setText("");
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <div>
      {(projects.data?.length ?? 0) > 1 && (
        <div className="mb-5 w-56">
          <Select
            label="Scope"
            value={projectId}
            onChange={setProjectId}
            groups={[{ label: "", options: projects.data!.map((p) => ({ value: p.id, label: p.isHome ? "Home (every task)" : p.name })) }]}
          />
        </div>
      )}
      {memory.error && (
        <p role="alert" className="text-2 text-fail">
          {memory.error.message}
        </p>
      )}
      {memory.data && <Meter loaded={memory.data.loaded} />}
      <p className="mt-2 text-2 text-ink-3">
        {project && !project.isHome ? `Tasks in ${project.name} load these notes and Home's.` : "Every task loads Home's notes."} Instructions come first, then the newest facts. A task keeps the notes
        it started with.
      </p>

      <SectionTitle>add a note</SectionTitle>
      <form onSubmit={add} className="grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)_auto] sm:items-start">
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
                    { value: "instruction", label: "Instruction" },
                    { value: "fact", label: "Fact" },
                  ],
                },
              ]}
            />
          )}
        </Field>
        <Field label="Note" error={error} hint={`${text.length} / ${MAX}`}>
          {(id, d) => (
            <TextInput
              id={id}
              aria-describedby={d}
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={MAX}
              required
              placeholder={kind === "instruction" ? "Reply in short paragraphs" : "My team ships on Thursdays"}
              invalid={!!error}
            />
          )}
        </Field>
        <Button variant="primary" type="submit" className="sm:mt-6">
          Add
        </Button>
      </form>

      <SectionTitle>{`notes${memory.data ? ` · ${memory.data.notes.length}` : ""}`}</SectionTitle>
      {memory.data && !memory.data.notes.length && <Empty title="No notes" detail="Notes come from here, or from a task when you approve its remember call." />}
      {memory.data?.notes.map((n) => (
        <NoteRow key={n.id} n={n} onChange={change} />
      ))}

      {!!memory.data?.archived.length && (
        <>
          <SectionTitle>archived</SectionTitle>
          {memory.data.archived.map((n) => (
            <NoteRow key={n.id} n={n} onChange={change} />
          ))}
        </>
      )}
    </div>
  );
}
