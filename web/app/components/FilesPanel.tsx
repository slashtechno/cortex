import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ChevronLeft, Download, File as FileIcon, Folder, Trash2, Upload } from "lucide-react";
import { formatBytes, MAX_UPLOAD_BYTES, type FileEntry, type FileScope } from "@cortex/shared";
import { api, buildUrl, errorMessage, extractError } from "../lib/api.ts";
import { uploadFiles } from "../lib/upload.ts";
import { Button } from "./ui/button.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { EmptyState } from "./EmptyState.tsx";
import { SegmentedControl } from "./SegmentedControl.tsx";

type Owner = { base: "sessions" | "projects"; id: string };

const TEXT_EXT = /\.(txt|md|json|csv|log|py|ts|tsx|js|jsx|html|css|sh|yaml|yml|toml|xml)$/i;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp)$/i;
const PREVIEW_LIMIT = 200_000;
const PREVIEW_FETCH_MAX = 5_000_000;

const filesUrl = (o: Owner, scope: FileScope, path: string, content = false, download = false) =>
  buildUrl([o.base, o.id, "files", ...(content ? ["content"] : [])], { query: { scope, path: path || undefined, download: download ? "1" : undefined } });

/** One folder tree in the box: browse, preview, upload and delete. */
export function FilesBrowser({ owner, scope, refreshKey, uploadFolder }: { owner: Owner; scope: FileScope; refreshKey?: unknown; uploadFolder?: string }) {
  const [path, setPath] = useState("");
  const [entries, setEntries] = useState<FileEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ entry: FileEntry; text?: string } | null>(null);
  const [removing, setRemoving] = useState<FileEntry | null>(null);
  const pickerRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(filesUrl(owner, scope, path), { credentials: "include" });
      if (!res.ok) throw new Error(await extractError(res, "could not list files"));
      setEntries((await res.json()) as FileEntry[]);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [owner.base, owner.id, scope, path]);

  useEffect(() => {
    setEntries(null);
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => clearInterval(timer);
  }, [load, refreshKey]);
  useEffect(() => {
    setPath("");
    setPreview(null);
  }, [owner.id, scope]);

  async function open(entry: FileEntry) {
    if (entry.kind === "directory") {
      setPath(entry.path);
      setPreview(null);
      return;
    }
    if (IMAGE_EXT.test(entry.name)) return setPreview({ entry });
    if (!TEXT_EXT.test(entry.name) || entry.size > PREVIEW_FETCH_MAX) return setPreview({ entry });
    try {
      const res = await fetch(filesUrl(owner, scope, entry.path, true), { credentials: "include" });
      if (!res.ok) throw new Error(await extractError(res, "could not read the file"));
      const text = await res.text();
      setPreview({ entry, text: text.length > PREVIEW_LIMIT ? `${text.slice(0, PREVIEW_LIMIT)}\n[…]` : text });
    } catch (err) {
      toast.error(`Could not open ${entry.name}: ${errorMessage(err)}`);
    }
  }

  async function upload(picked: File[]) {
    if (!picked.length) return;
    try {
      await uploadFiles(owner, scope, picked, path || uploadFolder);
    } catch (err) {
      toast.error(errorMessage(err));
    }
    await load();
  }

  async function remove(entry: FileEntry) {
    const res = await api[owner.base][":id"].files.$delete({ param: { id: owner.id }, query: { scope, path: entry.path } });
    setRemoving(null);
    if (!res.ok) toast.error(await extractError(res, "Could not delete"));
    if (preview?.entry.path === entry.path) setPreview(null);
    await load();
  }

  const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";

  return (
    <div className="grid gap-2 p-3">
      <div className="flex min-w-0 items-center gap-2">
        {path && (
          <Button variant="ghost" size="sm" aria-label="Up one folder" className="h-7 w-7 px-0" onClick={() => setPath(parent)}>
            <ChevronLeft />
          </Button>
        )}
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">/{path}</span>
        <input ref={pickerRef} type="file" multiple hidden onChange={(e) => { void upload(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
        <Button variant="outline" size="sm" onClick={() => pickerRef.current?.click()} className="gap-1.5">
          <Upload className="size-3.5" /> Upload
        </Button>
      </div>
      {error ? (
        <p className="text-sm text-destructive">{error}</p>
      ) : entries === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : entries.length === 0 ? (
        <EmptyState title="Nothing here yet">Files the agent writes and files you upload appear here.</EmptyState>
      ) : (
        <ul className="grid divide-y rounded-lg border">
          {entries.map((e) => (
            <li key={e.path} className="group flex min-w-0 items-center gap-2 px-2 py-1.5 text-sm">
              <button type="button" onClick={() => void open(e)} className="focus-ring flex min-w-0 flex-1 items-center gap-2 rounded text-left hover:text-primary">
                {e.kind === "directory" ? <Folder className="size-4 shrink-0 text-muted-foreground" /> : <FileIcon className="size-4 shrink-0 text-muted-foreground" />}
                <span className="truncate">{e.name}</span>
              </button>
              {e.kind === "file" && <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{formatBytes(e.size)}</span>}
              {e.kind === "file" && e.size > MAX_UPLOAD_BYTES && (
                <span title={`Larger than ${formatBytes(MAX_UPLOAD_BYTES)}, so it cannot be downloaded here`} aria-label={`${e.name} is too large to download`} className="rounded p-1 text-muted-foreground/40">
                  <Download className="size-3.5" />
                </span>
              )}
              {e.kind === "file" && e.size <= MAX_UPLOAD_BYTES && (
                <a href={filesUrl(owner, scope, e.path, true, true)} aria-label={`Download ${e.name}`} className="focus-ring rounded p-1 text-muted-foreground hover:text-foreground">
                  <Download className="size-3.5" />
                </a>
              )}
              <button type="button" aria-label={`Delete ${e.name}`} onClick={() => setRemoving(e)} className="focus-ring rounded p-1 text-muted-foreground hover:text-destructive">
                <Trash2 className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {preview && (
        <div className="animate-appear grid gap-1.5">
          <p className="truncate text-xs font-medium">{preview.entry.name}</p>
          {IMAGE_EXT.test(preview.entry.name) ? (
            <img src={filesUrl(owner, scope, preview.entry.path, true)} alt={preview.entry.name} className="max-h-72 rounded-lg border object-contain" />
          ) : preview.text !== undefined ? (
            <pre className="max-h-72 overflow-auto rounded-lg bg-stage p-3 font-mono text-xs whitespace-pre-wrap break-words text-stage-foreground">{preview.text}</pre>
          ) : (
            <p className="text-xs text-muted-foreground">This file type has no preview. Download it to open it.</p>
          )}
        </div>
      )}
      <ConfirmDialog
        open={removing !== null}
        title={`Delete ${removing?.name ?? ""}?`}
        description={removing?.kind === "directory" ? "The folder and everything in it are deleted." : "The file is deleted."}
        confirmLabel="Delete"
        destructive
        onConfirm={() => removing && void remove(removing)}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}

type Tab = "chat" | "project";

/** A chat's files, and its project's shared files when it is in a project. */
export function FilesPanel({ sessionId, projectId, refreshKey }: { sessionId: string; projectId: string | null; refreshKey?: unknown }) {
  const [tab, setTab] = useState<Tab>("chat");
  useEffect(() => {
    if (!projectId) setTab("chat");
  }, [projectId]);
  return (
    <div>
      {projectId && (
        <div className="px-3 pt-3">
          <SegmentedControl
            compact
            label="Files"
            value={tab}
            onChange={setTab}
            options={[
              { value: "chat", label: "Chat files" },
              { value: "project", label: "Project files" },
            ]}
            className="w-fit"
          />
        </div>
      )}
      <FilesBrowser owner={{ base: "sessions", id: sessionId }} scope={tab} refreshKey={refreshKey} uploadFolder={tab === "chat" ? "uploads" : undefined} />
    </div>
  );
}
