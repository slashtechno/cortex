// Lists every file in a session's data dir (data/session-data/<sessionId>/)
// — human uploads and agent-written files together, since the backend
// doesn't distinguish them for display purposes (SessionFileMeta.createdBy
// is the only signal, shown as a small badge here). Refetches on toggle-open
// and after each new event, so a file the agent just wrote shows up without
// a manual refresh.
import { useEffect, useState } from "react";
import { Download, Info, Trash2 } from "lucide-react";
import { ArtifactCard } from "./ArtifactCard.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { Skeleton } from "./ui/skeleton.tsx";
import { SimpleTooltip } from "./ui/tooltip.tsx";
import { cn } from "../lib/cn.ts";

function Header() {
  return (
    <div className="flex items-center gap-1.5 border-b border-border px-2 py-1.5 text-xs text-muted-foreground">
      <span>Session files</span>
      <SimpleTooltip label="Uploads and files the agent wrote to this session directly — separate from /workspace, the code-execution sandbox the terminal and workspace_exec use.">
        <Info className="size-3 cursor-help" />
      </SimpleTooltip>
    </div>
  );
}

const API_URL = import.meta.env.VITE_API_URL ?? "";

interface SessionFile {
  path: string;
  kind: "image" | "pdf" | "text" | "other";
  size: number;
  createdBy: "user" | "agent";
  updatedAt: string;
}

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

export function FilesPanel({ sessionId, refreshKey }: { sessionId: string; refreshKey: unknown }) {
  const [files, setFiles] = useState<SessionFile[] | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);

  function fetchFiles() {
    // credentials: "include" — required in dev, where web's Vite server talks to app directly
    // and is genuinely cross-origin, or the session cookie never reaches this request and it
    // 401s (production's same-origin Caddy proxy sends cookies by default either way, so this
    // only ever bites local dev — see CLAUDE.md's gotcha on this exact pattern).
    return fetch(`${API_URL}/api/sessions/${sessionId}/files`, { credentials: "include" }).then((r) => r.json());
  }

  useEffect(() => {
    let cancelled = false;
    fetchFiles()
      .then((data) => !cancelled && setFiles(data))
      .catch(() => !cancelled && setFiles([]));
    return () => {
      cancelled = true;
    };
  }, [sessionId, refreshKey]);

  async function handleDelete(path: string) {
    setPendingDelete(null);
    await fetch(`${API_URL}/api/sessions/${sessionId}/files/${path}`, { method: "DELETE", credentials: "include" });
    if (expanded === path) setExpanded(null);
    setFiles(await fetchFiles());
  }

  if (files === null)
    return (
      <div>
        <Header />
        <div className="flex flex-col gap-1 p-2">
          <Skeleton className="h-7 w-full" />
          <Skeleton className="h-7 w-full" />
          <Skeleton className="h-7 w-3/4" />
        </div>
      </div>
    );
  if (files.length === 0)
    return (
      <div>
        <Header />
        <p className="p-3 text-xs text-muted-foreground">No files in this session yet.</p>
      </div>
    );

  return (
    <div>
      <Header />
      <div className="flex max-h-96 flex-col gap-1 overflow-y-auto p-2">
      {files.map((f) => {
        const previewKind = PREVIEWABLE[extOf(f.path)];
        const isOpen = expanded === f.path;
        const fileUrl = `${API_URL}/api/sessions/${sessionId}/files/${f.path}`;
        return (
          <div key={f.path} className="rounded-md border border-border">
            <div className="flex w-full min-w-0 items-center justify-between gap-2 px-2 py-1.5 text-xs">
              <button
                type="button"
                onClick={() => (previewKind || f.kind === "image" ? setExpanded(isOpen ? null : f.path) : undefined)}
                className={cn(
                  "flex min-w-0 flex-1 items-center gap-2 text-left",
                  (previewKind || f.kind === "image") && "cursor-pointer hover:text-foreground"
                )}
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
                  title="Download"
                  className="rounded p-1 hover:bg-muted hover:text-foreground"
                >
                  <Download className="size-3.5" />
                </a>
                <button
                  type="button"
                  onClick={() => setPendingDelete(f.path)}
                  title="Delete"
                  className="rounded p-1 text-destructive hover:bg-muted"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </span>
            </div>
            {isOpen && previewKind && (
              <ArtifactCard kind={previewKind} path={f.path} sessionId={sessionId} />
            )}
            {isOpen && !previewKind && f.kind === "image" && (
              <img
                src={fileUrl}
                alt={f.path}
                className="max-h-64 w-full rounded-b-md object-contain"
              />
            )}
          </div>
        );
      })}
      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete file?"
        description={pendingDelete ? `"${pendingDelete}" will be permanently deleted.` : ""}
        confirmLabel="Delete"
        onConfirm={() => pendingDelete && handleDelete(pendingDelete)}
        onCancel={() => setPendingDelete(null)}
      />
      </div>
    </div>
  );
}
