// Move tasks, apps or memories to another project, picked from a searchable list or made here.
import { UNCATEGORIZED } from "@cortex/shared";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FolderPlus } from "lucide-react";
import { api } from "../lib/api.ts";
import { count } from "../lib/format.ts";
import { MEMORIES_IN_ALL, useProjects } from "../lib/ownership.ts";
import { Button, Dialog, FormActions, FormError } from "./Form.tsx";
import { NewProject } from "./NewProject.tsx";
import { ProjectPicker } from "./ProjectPicker.tsx";
import { useToast } from "./Toaster.tsx";

type Moved = { noun: "task" | "app" | "memory"; items: { id: string; projectId: string }[] };

const MOVE = { task: { run: api.moveTasks, key: "tasks" }, app: { run: api.moveApps, key: "apps" }, memory: { run: api.moveMemories, key: "memories" } };

export function MoveDialog({ noun, items, open, onOpenChange, onMoved }: Moved & { open: boolean; onOpenChange: (open: boolean) => void; onMoved?: () => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={items.length === 1 ? `Move ${noun}` : `Move ${count(items.length, noun)}`}>
      {open && <MoveForm noun={noun} items={items} onCancel={() => onOpenChange(false)} onDone={() => (onOpenChange(false), onMoved?.())} />}
    </Dialog>
  );
}

function MoveForm({ noun, items, onCancel, onDone }: Moved & { onCancel: () => void; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const projects = useProjects();
  const [to, setTo] = useState("");
  const [creating, setCreating] = useState(false);
  const uncategorized = noun === "memory" ? MEMORIES_IN_ALL : undefined;
  // Not one that holds them all already.
  const others = (projects.data ?? []).filter((p) => items.some((t) => t.projectId !== p.id));
  const move = useMutation({
    mutationFn: async () => {
      const p = others.find((x) => x.id === to);
      if (!p) throw new Error("Choose a project.");
      const { failed } = await MOVE[noun].run(
        items.map((t) => t.id),
        p.id,
      );
      await qc.invalidateQueries({ queryKey: [MOVE[noun].key] });
      if (failed.length) throw new Error(failed.map((f) => (items.length === 1 ? f.error : `${f.name}: ${f.error}`)).join(" "));
      toast.add({ title: `Moved to ${(p.id === UNCATEGORIZED && uncategorized) || p.name}` });
      onDone();
    },
  });
  return (
    <>
      <form onSubmit={(e) => (e.preventDefault(), move.mutate())} className="grid gap-4">
        {others.length > 0 && <ProjectPicker label={noun === "memory" ? "Loads in" : "Project"} value={to} onChange={setTo} projects={others} uncategorized={uncategorized} />}
        <Button size="sm" className="justify-self-start" onClick={() => setCreating(true)}>
          <FolderPlus size={14} strokeWidth={1.75} aria-hidden /> New project
        </Button>
        <FormError error={move.error} />
        <FormActions submit="Move" busy="Moving" pending={move.isPending} disabled={!to} onCancel={onCancel} />
      </form>
      {creating && <NewProject onOpenChange={setCreating} onCreated={setTo} />}
    </>
  );
}
