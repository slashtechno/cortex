import { useState } from "react";
import { Download, Info, Trash2 } from "lucide-react";
import type { SessionFileMeta } from "@cortex/shared";
import { api, extractError, sessionFileUrl } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { useAsyncResource } from "../lib/useAsyncResource.ts";
import { ArtifactCard } from "./ArtifactCard.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { IconButton } from "./IconButton.tsx";
import { Notice } from "./Notice.tsx";
import { PanelList } from "./PanelList.tsx";
import { SimpleTooltip } from "./ui/tooltip.tsx";

const PREVIEWABLE: Record<string, "html" | "svg" | "markdown"> = {
  ".svg": "svg",
  ".html": "html",
  ".htm": "html",
  ".md": "markdown",
};

function extOf(path: string): string {
  const i = path.lastIndexOf(".");
  return i === -1 ? "" : path.slice(i).toLowerCase();
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// Uploads and agent-written files share one list; `createdBy` is the only difference shown.
export function FilesPanel({ sessionId, refreshKey }: { sessionId: string; refreshKey: unknown }) {
  const { data: files, error, reload } = useAsyncResource(
    async (): Promise<SessionFileMeta[]> => {
      const res = await api.sessions[":id"].files.$get({ param: { id: sessionId } });
      if (!res.ok) throw new Error(await extractError(res, "Couldn't load files."));
      return (await res.json()) as SessionFileMeta[];
    },
    sessionId,
    refreshKey
  );
  const [expanded, setExpanded] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState("");

  async function handleDelete(path: string) {
    setPendingDelete(null);
    setDeleteError("");
    try {
      const res = await fetch(sessionFileUrl(sessionId, path), { method: "DELETE", credentials: "include" });
      if (!res.ok) throw new Error(await extractError(res, "Couldn't delete the file."));
      if (expanded === path) setExpanded(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Couldn't delete the file.");
    }
    reload();
  }

  return (
    <div>
      <div className="flex items-center gap-1.5 border-b border-border px-2 py-1.5 text-xs text-muted-foreground">
        <span>Session files</span>
        <SimpleTooltip label="Uploads and files the agent wrote to this session directly — separate from /workspace, the code-execution sandbox the terminal and workspace_exec use.">
          <Info className="size-3 cursor-help" />
        </SimpleTooltip>
      </div>
      <Notice className="px-3 pt-2">{deleteError}</Notice>
      <PanelList
        items={files}
        error={error}
        empty="No files in this session yet."
        getKey={(f) => f.path}
        renderItem={(f) => {
          const previewKind = PREVIEWABLE[extOf(f.path)];
          const expandable = previewKind || f.kind === "image";
          const isOpen = expanded === f.path;
          const fileUrl = sessionFileUrl(sessionId, f.path);
          return (
            <div className="rounded-md border border-border">
              <div className="flex w-full min-w-0 items-center justify-between gap-2 px-2 py-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => expandable && setExpanded(isOpen ? null : f.path)}
                  className={cn("flex min-w-0 flex-1 items-center gap-2 text-left", expandable && "cursor-pointer hover:text-foreground")}
                >
                  <span className="min-w-0 truncate font-mono">{f.path}</span>
                </button>
                <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
                  <span className="rounded bg-muted px-1 py-0.5">{f.createdBy}</span>
                  {formatSize(f.size)}
                  <a
                    href={fileUrl}
                    download
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Download ${f.path}`}
                    title="Download"
                    className="rounded p-1 hover:bg-muted hover:text-foreground"
                  >
                    <Download className="size-3.5" />
                  </a>
                  <IconButton label={`Delete ${f.path}`} onClick={() => setPendingDelete(f.path)} className="text-destructive hover:bg-muted">
                    <Trash2 className="size-3.5" />
                  </IconButton>
                </span>
              </div>
              {isOpen && previewKind && <ArtifactCard kind={previewKind} path={f.path} sessionId={sessionId} />}
              {isOpen && !previewKind && f.kind === "image" && (
                <img src={fileUrl} alt={f.path} className="max-h-64 w-full rounded-b-md object-contain" />
              )}
            </div>
          );
        }}
        footer={
          <ConfirmDialog
            open={pendingDelete !== null}
            title="Delete file?"
            description={pendingDelete ? `"${pendingDelete}" will be permanently deleted.` : ""}
            confirmLabel="Delete"
            onConfirm={() => pendingDelete && handleDelete(pendingDelete)}
            onCancel={() => setPendingDelete(null)}
          />
        }
      />
    </div>
  );
}
