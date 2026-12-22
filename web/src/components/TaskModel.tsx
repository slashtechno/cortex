// The task's model in the composer bar (its name; the provider in the title), changeable while it is not running.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Cpu } from "lucide-react";
import type { ModelRef, TaskSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { Dialog, FormError, quietChipClass } from "./Form.tsx";
import { ModelListNotes, ModelPicker, useModelLists } from "./ModelPicker.tsx";

export function TaskModel({ task, running }: { task: TaskSummary; running: boolean }) {
  const lists = useModelLists();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const choices = useQuery({ queryKey: ["choices"], queryFn: api.choices });
  const provider = lists.data?.find((p) => p.providerId === task.providerId)?.providerName;
  const value = task.providerId ? { providerId: task.providerId, model: task.model } : null;
  // A task whose provider was removed runs on the default model, so that is what it shows.
  const fallback = choices.data?.default?.model;
  const label = task.providerId ? `${provider ? `${provider} · ` : ""}${task.model}` : fallback ? `Default · ${fallback}` : "No model";

  const change = useMutation({
    mutationFn: async (m: ModelRef) => {
      await api.setTaskModel(task.id, m);
      await qc.invalidateQueries({ queryKey: ["tasks"] });
      setOpen(false);
    },
  });

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} title={label} aria-label={`Model: ${label}`} className={cn(quietChipClass, "shrink")}>
        <Cpu size={14} strokeWidth={1.75} aria-hidden className="shrink-0" />
        <span className="max-w-44 truncate">{task.providerId ? task.model : label}</span>
      </button>
      <Dialog open={open} onOpenChange={setOpen} title="Model">
        <div className="grid gap-3">
          <ModelPicker label="Model" value={value} onChange={(m) => change.mutate(m)} lists={lists.data} disabled={running || change.isPending} />
          {!task.providerId && <p className="text-2 text-ink-2">Its provider was removed, so it runs on the default model.</p>}
          {running && <p className="text-2 text-signal-ink">Stop the task or wait to change its model.</p>}
          {!running && <p className="text-2 text-ink-3">Applies from the next message.</p>}
          {lists.data && <ModelListNotes lists={lists.data} />}
          <FormError error={change.error} />
        </div>
      </Dialog>
    </>
  );
}
