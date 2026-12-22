// Trash: what was deleted, where it came from, restore or remove it, and Empty Trash.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCcw, Trash2 } from "lucide-react";
import type { TrashEntry } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { ago, bytes, count } from "../lib/format.ts";
import { filePath, parent } from "../lib/files.ts";
import { useProjects, useTasks, useSettings } from "../lib/ownership.ts";
import { Confirm } from "../components/Confirm.tsx";
import { useToast } from "../components/Toaster.tsx";
import { Empty, Loading, PageBody, SectionTitle } from "../components/Page.tsx";
import { Button, errorText, FormError, IconButton } from "../components/Form.tsx";
import { MiddleTruncate } from "../components/MiddleTruncate.tsx";

/** `shown`: a path as the app names it. */
function TrashRow({ e, shown }: { e: TrashEntry; shown: (path: string) => string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [removing, setRemoving] = useState(false);
  const name = shown(e.path).split(" / ").at(-1)!;
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["trash"] }), qc.invalidateQueries({ queryKey: ["files"] })]);
  const restore = useMutation({
    mutationFn: async () => {
      const r = await api.restore(e.id);
      toast.add({ title: "Restored", description: shown(r.path) });
      await refresh();
    },
    onError: (err) => toast.add({ title: "Restore failed", description: errorText(err), type: "error" }),
  });
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-rule py-2.5">
      <div className="min-w-0 flex-1 basis-60">
        <MiddleTruncate text={e.type === "dir" ? `${name}/` : name} className="text-3" />
        <MiddleTruncate text={shown(parent(e.path))} className="font-mono text-1 text-ink-3" />
      </div>
      <span className="font-mono text-1 text-ink-3 tabular-nums">
        {bytes(e.size)} · {ago(e.trashedAt)}
      </span>
      <div className="ml-auto flex gap-1">
        <Button variant="quiet" size="sm" disabled={restore.isPending} onClick={() => restore.mutate()}>
          <RotateCcw size={14} strokeWidth={1.75} aria-hidden /> Restore
        </Button>
        <IconButton icon={Trash2} label={`Delete ${name}`} onClick={() => setRemoving(true)} className="text-fail" />
      </div>
      <Confirm
        open={removing}
        onOpenChange={setRemoving}
        title={e.type === "dir" ? "Delete folder" : "Delete file"}
        path={shown(e.path)}
        detail="This cannot be undone."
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
  const settings = useSettings();
  const projects = useProjects();
  const tasks = useTasks();
  const [emptying, setEmptying] = useState(false);
  const entries = trash.data?.entries ?? [];
  const days = settings.data?.values.trashDays;
  return (
    <PageBody>
      {entries.length > 0 && (
        <SectionTitle
          aside={
            <Button variant="danger" size="sm" onClick={() => setEmptying(true)}>
              <Trash2 size={14} strokeWidth={1.75} aria-hidden /> Empty Trash
            </Button>
          }
        >
          {count(entries.length, "item")} · {bytes(trash.data?.bytes ?? 0)}
          {days !== undefined && ` · removed after ${days} days`}
        </SectionTitle>
      )}
      <FormError error={trash.error} />
      {trash.isPending && <Loading />}
      {trash.data && entries.length === 0 && <Empty title="Trash is empty" detail={`Deleted files, tasks and projects land here${days === undefined ? "" : ` and are removed after ${days} days`}.`} />}
      <ul>
        {entries.map((e) => (
          <TrashRow key={e.id} e={e} shown={(path) => filePath(path, projects.data ?? [], tasks.data ?? [])} />
        ))}
      </ul>
      <Confirm
        open={emptying}
        onOpenChange={setEmptying}
        title="Empty Trash"
        path="cortex / Trash"
        detail={`Removes ${count(entries.length, "item")} (${bytes(trash.data?.bytes ?? 0)}) for good.`}
        action="Empty Trash"
        onConfirm={async () => {
          await api.emptyTrash();
          await qc.invalidateQueries({ queryKey: ["trash"] });
        }}
      />
    </PageBody>
  );
}
