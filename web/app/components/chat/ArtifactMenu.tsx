import { useState } from "react";
import { MoreHorizontal, Trash2 } from "lucide-react";
import { artifactTarget, type Artifact } from "../../lib/artifacts.ts";
import { deleteArtifact } from "../../lib/chatActions.ts";
import { ConfirmDialog } from "../ConfirmDialog.tsx";
import { Button } from "../ui/button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu.tsx";

/** Overflow menu for managing one artifact, wherever it is listed. Deleting leaves the agent's own history unchanged. */
export function ArtifactMenu({ sessionId, artifact, onDeleted }: { sessionId: string; artifact: Artifact; onDeleted?: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    const res = await deleteArtifact(sessionId, artifactTarget(artifact));
    setBusy(false);
    if (!res) return;
    setAsking(false);
    onDeleted?.();
  }

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="size-8 shrink-0 px-0 text-muted-foreground md:size-7" aria-label="Artifact actions" title="Artifact actions">
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={() => setAsking(true)}>
            <Trash2 className="size-3.5" /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={asking}
        title="Delete this artifact?"
        description={artifact.key !== undefined ? "This removes every version of it from the chat." : "This removes it from the chat."}
        confirmLabel="Delete"
        busyLabel="Deleting…"
        destructive
        busy={busy}
        onConfirm={confirm}
        onCancel={() => setAsking(false)}
      >
        <p>The agent still has it in its own history.</p>
      </ConfirmDialog>
    </>
  );
}
