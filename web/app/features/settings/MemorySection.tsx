import { useState } from "react";
import { Plus } from "lucide-react";
import type { MemoryEntry } from "@cortex/shared";
import { api, errorMessage, extractError } from "../../lib/api.ts";
import { formatDateTime } from "../../lib/formatDate.ts";
import { useAsyncResource } from "../../lib/useAsyncResource.ts";
import { FormSection } from "../../components/FormSection.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select.tsx";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { EmptyState } from "../../components/EmptyState.tsx";
import { ListSkeleton } from "../../components/ListSkeleton.tsx";
import { RowAction } from "../../components/RowAction.tsx";
import { useProjects } from "../../lib/sessions.ts";

const EVERYTHING = "__everything__";
const MAX_CHARS = 300;

async function loadMemory(): Promise<MemoryEntry[]> {
  const res = await api.memory.$get();
  if (!res.ok) throw new Error(await extractError(res, "failed to load memory"));
  return (await res.json()) as MemoryEntry[];
}

/** The notes the agent saved, and a way to add or delete one. */
export function MemorySection() {
  const { data: notes, error: loadError, reload } = useAsyncResource(loadMemory, "memory");
  const [allProjects] = useProjects();
  const projects = allProjects.filter((p) => !p.archived);
  const [text, setText] = useState("");
  const [scope, setScope] = useState(EVERYTHING);
  const [pendingDelete, setPendingDelete] = useState<MemoryEntry | null>(null);
  const [error, setError] = useState("");

  async function add() {
    setError("");
    try {
      const res = await api.memory.$post({ json: { text, ...(scope === EVERYTHING ? {} : { project: scope }) } });
      if (!res.ok) return setError(await extractError(res, "failed to save the note"));
      setText("");
      reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function remove() {
    if (!pendingDelete) return;
    setError("");
    try {
      const res = await api.memory[":id"].$delete({ param: { id: String(pendingDelete.id) } });
      if (!res.ok) setError(await extractError(res, "failed to delete the note"));
    } catch (err) {
      setError(errorMessage(err));
    }
    setPendingDelete(null);
    reload();
  }

  return (
    <FormSection
      title="Memory"
      description="Notes the agent saves for later chats. A note for everything goes into every chat; a project's note goes into the chats in that project."
      error={error || loadError || undefined}
    >
      <div className="grid max-w-3xl gap-3">
        {notes === null ? (
          <ListSkeleton rows={2} />
        ) : notes.length === 0 ? (
          <EmptyState title="No notes yet">The agent saves one when it learns something lasting about you or a project.</EmptyState>
        ) : (
          <ul className="divide-y rounded-xl border bg-card">
            {notes.map((n) => (
              <li key={n.id} className="flex items-start gap-2 px-3 py-2">
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <span className="text-sm break-words">{n.text}</span>
                  <span className="text-xs text-muted-foreground">
                    {n.projectName ?? "Everything"} · {formatDateTime(n.createdAt)}
                  </span>
                </div>
                <RowAction tone="destructive" onClick={() => setPendingDelete(n)}>
                  Delete
                </RowAction>
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            aria-label="New note"
            placeholder="Add a note"
            maxLength={MAX_CHARS}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && text.trim() && add()}
          />
          <Select value={scope} onValueChange={setScope}>
            <SelectTrigger aria-label="Applies to" className="sm:w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={EVERYTHING}>Everything</SelectItem>
              {projects.map((p) => (
                <SelectItem key={p.id} value={p.slug}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button size="sm" variant="outline" onClick={add} disabled={!text.trim()} className="h-9">
            <Plus /> Add
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete note"
        description={`Delete "${pendingDelete?.text}"? It can't be recovered.`}
        confirmLabel="Delete"
        destructive
        onConfirm={remove}
        onCancel={() => setPendingDelete(null)}
      />
    </FormSection>
  );
}
