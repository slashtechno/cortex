// A project's default model: new tasks in it start on this model; none follows the default model.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ProjectSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { Button, Dialog, errorText } from "./Form.tsx";
import { ModelPicker, useModelLists } from "./ModelPicker.tsx";
import { projectLabel } from "../lib/ownership.ts";

export function ProjectModel({ project: p, open, onOpenChange }: { project: ProjectSummary; open: boolean; onOpenChange: (o: boolean) => void }) {
  const lists = useModelLists();
  const choices = useQuery({ queryKey: ["choices"], queryFn: api.choices, enabled: open });
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const save = async (m: ProjectSummary["model"]) => {
    setError(null);
    try {
      await api.setProjectModel(p.id, m);
      await qc.invalidateQueries({ queryKey: ["projects"] });
    } catch (e) {
      setError(errorText(e));
    }
  };
  const fallback = choices.data?.default;
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={`Default model · ${projectLabel(p)}`}>
      <div className="grid gap-3">
        <ModelPicker
          label="Default model"
          value={p.model}
          onChange={(m) => void save(m)}
          lists={lists.data ?? []}
          placeholder={fallback ? `The default model (${fallback.model})` : "The default model"}
        />
        <p className="text-2 text-ink-3">For new tasks here; existing tasks keep theirs.</p>
        {p.model && (
          <Button variant="quiet" className="justify-self-start" onClick={() => void save(null)}>
            Use the default model
          </Button>
        )}
        {error && (
          <p role="alert" className="text-2 text-fail">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
