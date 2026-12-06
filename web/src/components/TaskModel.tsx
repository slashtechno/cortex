// The task's model in the header (provider · model), changeable while it is not running.
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Cpu } from "lucide-react";
import type { ModelRef, TaskSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { Dialog, errorText } from "./Form.tsx";
import { ModelListNotes, ModelPicker, useModelLists } from "./ModelPicker.tsx";

export function TaskModel({ task, running, onChange = api.setTaskModel }: { task: TaskSummary; running: boolean; onChange?: (id: string, m: ModelRef) => Promise<unknown> }) {
  const lists = useModelLists();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const provider = lists.data?.find((p) => p.providerId === task.providerId)?.providerName;
  const value = task.providerId ? { providerId: task.providerId, model: task.model } : null;
  const label = `${provider ? `${provider} · ` : ""}${task.model || "no model"}`;

  async function change(m: ModelRef) {
    setError(null);
    try {
      await onChange(task.id, m);
      await qc.invalidateQueries({ queryKey: ["tasks"] });
      setOpen(false);
    } catch (e) {
      setError(errorText(e));
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={label}
        aria-label={`Model: ${label}`}
        className="press inline-flex h-8 min-w-0 shrink items-center gap-1.5 rounded-1 px-2 font-mono text-1 text-ink-2"
      >
        <Cpu size={14} strokeWidth={1.75} aria-hidden className="shrink-0" />
        <span className="max-w-44 truncate max-md:hidden">{label}</span>
      </button>
      <Dialog open={open} onOpenChange={setOpen} title="Model">
        <div className="grid gap-3">
          <ModelPicker label="Model" value={value} onChange={(m) => void change(m)} lists={lists.data ?? []} />
          {running && <p className="text-2 text-signal-ink">The task is running. Stop it or wait to change its model.</p>}
          {!running && <p className="text-2 text-ink-3">The next message runs on the chosen model.</p>}
          {lists.data && <ModelListNotes lists={lists.data} />}
          {error && (
            <p role="alert" className="text-2 text-fail">
              {error}
            </p>
          )}
        </div>
      </Dialog>
    </>
  );
}
