import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ChevronLeft, Download, File as FileIcon, Folder, Trash2, Upload } from "lucide-react";
import { formatBytes, type FileEntry, type FileScope } from "@cortex/shared";
import { api, buildUrl, errorMessage, extractError } from "../lib/api.ts";
import { uploadFiles } from "../lib/upload.ts";
import { Button } from "./ui/button.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { FilePreviewPane } from "./FilePreviewPane.tsx";
import { PanelList } from "./PanelList.tsx";
import { PanelRow } from "./PanelRow.tsx";
import { SegmentedControl } from "./SegmentedControl.tsx";

type Owner = { base: "sessions" | "projects"; id: string };

const filesUrl = (o: Owner, scope: FileScope, path: string, content = false, download = false) =>
  buildUrl([o.base, o.id, "files", ...(content ? ["content"] : [])], { query: { scope, path: path || undefined, download: download ? "1" : undefined } });

/** One folder tree in the box: browse, preview, upload and delete. */
export function FilesBrowser({ owner, scope, refreshKey, uploadFolder, onPreviewing }: { owner: Owner; scope: FileScope; refreshKey?: unknown; uploadFolder?: string; onPreviewing?: (previewing: boolean) => void }) {
  const [path, setPath] = useState("");
  const [entries, setEntries] = useState<FileEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewPath, setPreviewPath] = useState<string | null>(null);
  // Looked up in the polled listing, so the preview follows the file as it changes.
  const preview = entries?.find((e) => e.kind === "file" && e.path === previewPath) ?? null;
  const previewing = preview !== null;
  useEffect(() => onPreviewing?.(previewing), [previewing, onPreviewing]);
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

  // The listing is cleared only when the folder changes, so a refresh never closes an open preview.
  useEffect(() => setEntries(null), [load]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => clearInterval(timer);
  }, [load, refreshKey]);
  useEffect(() => {
    setPath("");
    setPreviewPath(null);
  }, [owner.id, scope]);

  function go(next: string) {
    setPath(next);
    setPreviewPath(null);
  }

  function open(entry: FileEntry) {
    if (entry.kind === "directory") go(entry.path);
    else setPreviewPath(entry.path);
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
    if (previewPath === entry.path) setPreviewPath(null);
    await load();
  }

  const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";

  return (
    <div className="grid gap-2 p-3">
      {preview ? (
        <FilePreviewPane
          entry={preview}
          url={filesUrl(owner, scope, preview.path, true)}
          downloadUrl={filesUrl(owner, scope, preview.path, true, true)}
          onBack={() => setPreviewPath(null)}
        />
      ) : (
        <>
          <div className="flex min-w-0 items-center gap-2">
            {path && (
              <Button variant="ghost" size="sm" aria-label="Up one folder" className="h-7 w-7 px-0" onClick={() => go(parent)}>
                <ChevronLeft />
              </Button>
            )}
            <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">/{path}</span>
            <input ref={pickerRef} type="file" multiple hidden onChange={(e) => { void upload(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
            <Button variant="outline" size="sm" onClick={() => pickerRef.current?.click()} className="gap-1.5">
              <Upload className="size-3.5" /> Upload
            </Button>
          </div>
          <div className="rounded-lg border">
            <PanelList
              className="max-h-none overflow-visible"
              items={entries}
              error={error}
              empty="Nothing here yet. Files the agent writes and files you upload appear here."
              getKey={(e) => e.path}
              renderItem={(e) => (
                <PanelRow icon={e.kind === "directory" ? Folder : FileIcon} name={e.name} hint={e.kind === "file" ? formatBytes(e.size) : undefined} onOpen={() => open(e)}>
                  {e.kind === "file" && (
                    <a href={filesUrl(owner, scope, e.path, true, true)} aria-label={`Download ${e.name}`} className="focus-ring rounded p-1 text-muted-foreground hover:text-foreground">
                      <Download className="size-3.5" />
                    </a>
                  )}
                  <button type="button" aria-label={`Delete ${e.name}`} onClick={() => setRemoving(e)} className="focus-ring rounded p-1 text-muted-foreground hover:text-destructive">
                    <Trash2 className="size-3.5" />
                  </button>
                </PanelRow>
              )}
            />
          </div>
        </>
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
  const [previewing, setPreviewing] = useState(false);
  useEffect(() => {
    if (!projectId) setTab("chat");
  }, [projectId]);
  return (
    <div>
      {projectId && !previewing && (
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
      <FilesBrowser owner={{ base: "sessions", id: sessionId }} scope={tab} refreshKey={refreshKey} uploadFolder={tab === "chat" ? "uploads" : undefined} onPreviewing={setPreviewing} />
    </div>
  );
}
