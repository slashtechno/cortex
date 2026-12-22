import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ProjectSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { Button, Dialog, FormError } from "./Form.tsx";
import { ModelPicker, useModelLists } from "./ModelPicker.tsx";
import { projectLabel } from "../lib/ownership.ts";

export function ProjectModel({ project: p, open, onOpenChange }: { project: ProjectSummary; open: boolean; onOpenChange: (o: boolean) => void }) {
  const lists = useModelLists();
  const choices = useQuery({ queryKey: ["choices"], queryFn: api.choices, enabled: open });
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: async (m: ProjectSummary["model"]) => {
      await api.setProjectModel(p.id, m);
      await qc.invalidateQueries({ queryKey: ["projects"] });
    },
  });
  const fallback = choices.data?.default;
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={`Default model · ${projectLabel(p)}`}>
      <div className="grid gap-3">
        <ModelPicker
          label="Default model"
          value={p.model}
          onChange={(m) => save.mutate(m)}
          lists={lists.data}
          disabled={save.isPending}
          placeholder={fallback ? `The default model (${fallback.model})` : "The default model"}
        />
        <p className="text-2 text-ink-3">For new tasks here; existing tasks keep theirs.</p>
        {p.model && (
          <Button variant="quiet" className="justify-self-start" disabled={save.isPending} onClick={() => save.mutate(null)}>
            Use the default model
          </Button>
        )}
        <FormError error={save.error} />
      </div>
    </Dialog>
  );
}
