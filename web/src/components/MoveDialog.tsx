// Move tasks or apps to another project, picked from a searchable list.
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api.ts";
import { count } from "../lib/format.ts";
import { projectLabel, useProjects } from "../lib/ownership.ts";
import { Dialog, FormActions, FormError } from "./Form.tsx";
import { ProjectPicker } from "./ProjectPicker.tsx";
import { useToast } from "./Toaster.tsx";

type Moved = { noun: "task" | "app"; items: { id: string; projectId: string }[] };

const MOVE = { task: { run: api.moveTasks, key: "tasks" }, app: { run: api.moveApps, key: "apps" } };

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
      toast.add({ title: `Moved to ${projectLabel(p)}` });
      onDone();
    },
  });
  return (
    <form onSubmit={(e) => (e.preventDefault(), move.mutate())} className="grid gap-4">
      <ProjectPicker label="Project" value={to} onChange={setTo} projects={others} />
      <FormError error={move.error} />
      <FormActions submit="Move" busy="Moving" pending={move.isPending} disabled={!to} onCancel={onCancel} />
    </form>
  );
}
