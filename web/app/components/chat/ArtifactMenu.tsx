import { useState } from "react";
import { MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { artifactTitle, type Artifact } from "../../lib/artifacts.ts";
import { deleteArtifact, renameArtifact } from "../../lib/chatActions.ts";
import { onEnter } from "../../lib/keys.ts";
import { ConfirmDialog } from "../ConfirmDialog.tsx";
import { Button } from "../ui/button.tsx";
import { Input } from "../ui/input.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu.tsx";

/** Overflow menu for managing one artifact, wherever it is listed. Deleting leaves the agent's own history unchanged. */
export function ArtifactMenu({ sessionId, artifact, onDeleted }: { sessionId: string; artifact: Artifact; onDeleted?: () => void }) {
  const [asking, setAsking] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    const res = await deleteArtifact(sessionId, artifact.key);
    setBusy(false);
    if (!res) return;
    setAsking(false);
    onDeleted?.();
  }

  async function rename() {
    const title = draft.trim();
    if (!title) return;
    setBusy(true);
    const res = await renameArtifact(sessionId, artifact.key, title);
    setBusy(false);
    if (res) setRenaming(false);
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="size-8 shrink-0 px-0 text-muted-foreground md:size-7" aria-label="Artifact actions" title="Artifact actions">
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem
            onSelect={() => {
              setDraft(artifactTitle(artifact));
              setRenaming(true);
            }}
          >
            <Pencil className="size-3.5" /> Rename
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setAsking(true)}>
            <Trash2 className="size-3.5" /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog open={renaming} title="Rename this artifact" confirmLabel="Rename" busyLabel="Renaming…" busy={busy} confirmDisabled={!draft.trim()} onConfirm={rename} onCancel={() => setRenaming(false)}>
        <Input autoFocus value={draft} aria-label="Artifact name" maxLength={200} onChange={(e) => setDraft(e.target.value)} onKeyDown={onEnter(() => void rename())} />
      </ConfirmDialog>
      <ConfirmDialog
        open={asking}
        title="Delete this artifact?"
        description="This removes every version of it from the chat."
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
