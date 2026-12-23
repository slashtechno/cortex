// Move tasks to another project, picked from a searchable list.
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { TaskSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { count } from "../lib/format.ts";
import { projectLabel, useProjects } from "../lib/ownership.ts";
import { Dialog, FormActions, FormError } from "./Form.tsx";
import { ProjectPicker } from "./ProjectPicker.tsx";
import { useToast } from "./Toaster.tsx";

type Moved = Pick<TaskSummary, "id" | "projectId">[];

export function MoveDialog({ tasks, open, onOpenChange, onMoved }: { tasks: Moved; open: boolean; onOpenChange: (open: boolean) => void; onMoved?: () => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={tasks.length === 1 ? "Move task" : `Move ${count(tasks.length, "task")}`}>
      {open && <MoveForm tasks={tasks} onCancel={() => onOpenChange(false)} onDone={() => (onOpenChange(false), onMoved?.())} />}
    </Dialog>
  );
}

function MoveForm({ tasks, onCancel, onDone }: { tasks: Moved; onCancel: () => void; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const projects = useProjects();
  const [to, setTo] = useState("");
  // Not one that holds them all already.
  const others = (projects.data ?? []).filter((p) => tasks.some((t) => t.projectId !== p.id));
  const move = useMutation({
    mutationFn: async () => {
      const p = others.find((x) => x.id === to);
      if (!p) throw new Error("Choose a project.");
      const { failed } = await api.moveTasks(
        tasks.map((t) => t.id),
        p.id,
      );
      await qc.invalidateQueries({ queryKey: ["tasks"] });
      if (failed.length) throw new Error(failed.map((f) => (tasks.length === 1 ? f.error : `${f.name}: ${f.error}`)).join(" "));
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
