import { useRef, useState } from "react";
import type { ProjectImpact } from "@cortex/shared";
import { api, extractError } from "../../lib/api.ts";
import { deleteProject } from "../../lib/chatActions.ts";
import { useAsyncResource } from "../../lib/useAsyncResource.ts";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

async function loadImpact(id: string): Promise<ProjectImpact> {
  const res = await api.projects[":id"].impact.$get({ param: { id } });
  if (!res.ok) throw new Error(await extractError(res, "Could not check the project"));
  return res.json();
}

/** Shows what the project holds, deletes it on confirm, then reports back so the caller can leave its page. */
export function DeleteProjectDialog({
  project,
  onClose,
  onDeleted,
}: {
  project: { id: string; name: string } | null;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { data: impact, error } = useAsyncResource(() => (project ? loadImpact(project.id) : Promise.resolve(null)), project?.id);
  const [busy, setBusy] = useState(false);
  // The title keeps the last name while the dialog closes.
  const name = useRef("");
  if (project) name.current = project.name;
  async function confirm() {
    if (!project) return;
    setBusy(true);
    const ok = await deleteProject(project.id);
    setBusy(false);
    if (ok) {
      onClose();
      onDeleted();
    }
  }
  return (
    <ConfirmDialog
      open={project !== null}
      title={`Delete "${name.current}"?`}
      description="The project, its chats, its scheduled jobs, its notes, its apps and its files are removed for good."
      confirmLabel="Delete project"
      busyLabel="Deleting…"
      destructive
      busy={busy}
      confirmDisabled={!impact}
      onConfirm={() => void confirm()}
      onCancel={onClose}
    >
      {error && <p className="text-destructive">{error}</p>}
      {impact && (
        <ul className="list-disc pl-5">
          <li>{plural(impact.chats, "chat")} (archived included)</li>
          <li>{plural(impact.jobs, "scheduled job")}</li>
          <li>{plural(impact.notes, "note")}</li>
          <li>{plural(impact.apps, "app")} stored in the project folder</li>
        </ul>
      )}
    </ConfirmDialog>
  );
}
