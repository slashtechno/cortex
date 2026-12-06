// Trash: what was deleted, where it came from, restore or remove it, and Empty Trash.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCcw, Trash2 } from "lucide-react";
import type { TrashEntry } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { ago, bytes } from "../lib/format.ts";
import { filePath } from "../lib/files.ts";
import { useProjects, useTasks } from "../lib/ownership.ts";
import { Confirm } from "../components/Confirm.tsx";
import { useToast } from "../components/Toaster.tsx";
import { Empty, PageBody, SectionTitle } from "../components/Page.tsx";

export function TrashRow({ e, path }: { e: TrashEntry; path: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["trash"] }), qc.invalidateQueries({ queryKey: ["files"] })]);
  async function restore() {
    setBusy(true);
    try {
      const r = await api.restore(e.id);
      toast.add({ title: "Restored", description: r.path });
      await refresh();
    } catch (err) {
      toast.add({ title: "Restore failed", description: err instanceof Error ? err.message : String(err), type: "error" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-rule py-2.5">
      <div className="min-w-0 flex-1 basis-60">
        <p className="truncate text-3">
          {e.name}
          {e.type === "dir" && <span className="text-ink-3">/</span>}
        </p>
        <p className="truncate font-mono text-1 text-ink-3" title={path}>
          {path}
        </p>
      </div>
      <span className="font-mono text-1 text-ink-3 tabular-nums">
        {bytes(e.size)} · {ago(e.trashedAt)}
      </span>
      <div className="flex gap-1">
        <button type="button" disabled={busy} onClick={() => void restore()} className="press inline-flex h-8 items-center gap-1.5 rounded-1 px-2.5 text-2 text-ink-2 disabled:opacity-50">
          <RotateCcw size={14} strokeWidth={1.75} aria-hidden /> Restore
        </button>
        <button type="button" aria-label={`Delete ${e.name} now`} onClick={() => setRemoving(true)} className="press inline-flex size-8 items-center justify-center rounded-1 text-fail">
          <Trash2 size={14} strokeWidth={1.75} aria-hidden />
        </button>
      </div>
      <Confirm
        open={removing}
        onOpenChange={setRemoving}
        title="Delete now"
        path={path}
        detail="Removes it from Trash for good. This cannot be undone."
        action="Delete"
        onConfirm={async () => {
          await api.emptyTrash(e.id);
          await refresh();
        }}
      />
    </li>
  );
}

export function Trash() {
  const qc = useQueryClient();
  const trash = useQuery({ queryKey: ["trash"], queryFn: api.trash });
  const settings = useQuery({ queryKey: ["settings"], queryFn: api.settings });
  const projects = useProjects();
  const tasks = useTasks();
  const [emptying, setEmptying] = useState(false);
  const entries = trash.data?.entries ?? [];
  const days = settings.data?.values.trashDays;
  return (
    <PageBody>
      <SectionTitle
        aside={
          entries.length > 0 && (
            <button type="button" onClick={() => setEmptying(true)} className="press inline-flex h-8 items-center gap-1.5 rounded-1 px-2.5 text-2 text-fail">
              <Trash2 size={14} strokeWidth={1.75} aria-hidden /> Empty Trash
            </button>
          )
        }
      >
        {entries.length} {entries.length === 1 ? "item" : "items"} · {bytes(trash.data?.bytes ?? 0)}
        {days !== undefined && ` · removed after ${days} days`}
      </SectionTitle>
      {trash.error && (
        <p role="alert" className="text-2 text-fail">
          {trash.error.message}
        </p>
      )}
      {trash.data && entries.length === 0 && <Empty title="Trash is empty" detail="Deleted files, tasks and projects land here." />}
      <ul>
        {entries.map((e) => (
          <TrashRow key={e.id} e={e} path={filePath(e.path, projects.data ?? [], tasks.data ?? [])} />
        ))}
      </ul>
      <Confirm
        open={emptying}
        onOpenChange={setEmptying}
        title="Empty Trash"
        path="home / .trash"
        detail={`Removes ${entries.length} ${entries.length === 1 ? "item" : "items"} (${bytes(trash.data?.bytes ?? 0)}) for good. This cannot be undone.`}
        action="Empty Trash"
        onConfirm={async () => {
          await api.emptyTrash();
          await qc.invalidateQueries({ queryKey: ["trash"] });
        }}
      />
    </PageBody>
  );
}
