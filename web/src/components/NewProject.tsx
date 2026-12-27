// The dialog that makes a project.
import { useQueryClient } from "@tanstack/react-query";
import { MAX_PROJECT_NAME } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { NameDialog } from "./NameDialog.tsx";

export function NewProject({ onOpenChange, onCreated }: { onOpenChange: (open: boolean) => void; onCreated?: (projectId: string) => void }) {
  const qc = useQueryClient();
  return (
    <NameDialog
      onOpenChange={onOpenChange}
      title="New project"
      label="Project name"
      action="Create"
      maxLength={MAX_PROJECT_NAME}
      onSave={async (name) => {
        const { id } = await api.createProject(name);
        await qc.invalidateQueries({ queryKey: ["projects"] });
        onCreated?.(id);
      }}
    />
  );
}
