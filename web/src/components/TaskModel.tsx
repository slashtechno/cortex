// The task's model in the composer bar, changeable while it is not running. A change applies from the next message.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ModelRef, TaskSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { ModelPicker, useModelLists } from "./ModelPicker.tsx";
import { useToast } from "./Toaster.tsx";

export function TaskModel({ task, running }: { task: TaskSummary; running: boolean }) {
  const lists = useModelLists();
  const qc = useQueryClient();
  const toast = useToast();
  const choices = useQuery({ queryKey: ["choices"], queryFn: api.choices });
  // A task whose provider was removed runs on the default model, so that is what it shows.
  const fallback = choices.data?.default?.model;
  const change = useMutation({
    mutationFn: async (m: ModelRef) => {
      await api.setTaskModel(task.id, m);
      await qc.invalidateQueries({ queryKey: ["tasks"] });
    },
    onError: toast.failed("Could not change the model"),
  });
  const value = change.isPending ? change.variables : task.providerId ? { providerId: task.providerId, model: task.model } : null;
  return (
    <span className="inline-flex min-w-0" title={running ? "Stop the task or wait to change its model." : undefined}>
      <ModelPicker
        label="Model"
        quiet
        value={value}
        onChange={(m) => change.mutate(m)}
        lists={lists.data}
        placeholder={fallback ? `Default · ${fallback}` : "No model"}
        disabled={running || change.isPending}
      />
    </span>
  );
}
