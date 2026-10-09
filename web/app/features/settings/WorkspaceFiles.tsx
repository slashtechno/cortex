import { useCallback, useEffect, useState } from "react";
import { ChevronRight, File, Folder, Plus } from "lucide-react";
import type { FileEntry, FileScope, Session } from "@cortex/shared";
import { api, buildUrl, errorMessage, extractError } from "../../lib/api.ts";
import { FormSection } from "../../components/FormSection.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Textarea } from "../../components/ui/textarea.tsx";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { EmptyState } from "../../components/EmptyState.tsx";
import { Notice } from "../../components/Notice.tsx";
import { ListSkeleton } from "../../components/ListSkeleton.tsx";
import { RowAction } from "../../components/RowAction.tsx";

// The files routes address a folder through a chat. Memory and skills are global, so any chat will do;
// one is created when there are none.
async function anyChatId(): Promise<string> {
  const list = await api.sessions.$get();
  if (list.ok) {
    const first = ((await list.json()) as Session[]).find((s) => !s.archived);
    if (first) return first.id;
  }
  const created = await api.sessions.$post({ json: {} });
  if (!created.ok) throw new Error(await extractError(created, "failed to open the workspace"));
  return ((await created.json()) as Session).id;
}

const contentUrl = (chatId: string, scope: FileScope, path: string) =>
  buildUrl(["sessions", chatId, "files", "content"], { query: { scope, path } });

const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/** Browse and edit the global memory or skills folder in the box. */
export function WorkspaceFiles({ scope, title, description, newFileHint }: { scope: "memory" | "skills"; title: string; description: string; newFileHint: string }) {
  const [chatId, setChatId] = useState<string | null>(null);
  const [dir, setDir] = useState("");
  const [entries, setEntries] = useState<FileEntry[] | null>(null);
  const [open, setOpen] = useState<{ path: string; text: string; saved: string } | null>(null);
  const [newName, setNewName] = useState("");
  const [pendingDelete, setPendingDelete] = useState<FileEntry | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    anyChatId().then(setChatId, (e) => setError(errorMessage(e)));
  }, []);

  const list = useCallback(
    async (id: string, path: string) => {
      setError("");
      try {
        const res = await api.sessions[":id"].files.$get({ param: { id }, query: { scope, path: path || undefined } });
        if (!res.ok) return setError(await extractError(res, "failed to list files"));
        setEntries((await res.json()) as FileEntry[]);
      } catch {
        setError("failed to list files — check your connection");
      }
    },
    [scope]
  );

  useEffect(() => {
    if (chatId) list(chatId, dir);
  }, [chatId, dir, list]);

  async function openFile(path: string) {
    if (!chatId) return;
    setError("");
    try {
      const res = await fetch(contentUrl(chatId, scope, path), { credentials: "include" });
      if (!res.ok) return setError(await extractError(res, "failed to open the file"));
      const text = await res.text();
      setOpen({ path, text, saved: text });
    } catch {
      setError("failed to open the file — check your connection");
    }
  }

  async function write(path: string, text: string): Promise<boolean> {
    if (!chatId) return false;
    try {
      const res = await fetch(contentUrl(chatId, scope, path), { method: "PUT", credentials: "include", body: text });
      if (!res.ok) {
        setError(await extractError(res, "failed to save the file"));
        return false;
      }
      return true;
    } catch {
      setError("failed to save the file — check your connection");
      return false;
    }
  }

  async function save() {
    if (!open) return;
    setSaving(true);
    setError("");
    if (await write(open.path, open.text)) setOpen({ ...open, saved: open.text });
    setSaving(false);
  }

  async function create() {
    const name = newName.trim().replace(/^\/+/, "");
    if (!name || !chatId) return;
    const path = join(dir, name);
    if (await write(path, "")) {
      setNewName("");
      await list(chatId, dir);
      await openFile(path);
    }
  }

  async function remove() {
    if (!pendingDelete || !chatId) return;
    const res = await api.sessions[":id"].files.$delete({ param: { id: chatId }, query: { scope, path: pendingDelete.path } });
    if (!res.ok) setError(await extractError(res, "failed to delete"));
    if (open && (open.path === pendingDelete.path || open.path.startsWith(`${pendingDelete.path}/`))) setOpen(null);
    setPendingDelete(null);
    await list(chatId, dir);
  }

  const crumbs = dir ? dir.split("/") : [];
  const dirty = open !== null && open.text !== open.saved;

  return (
    <FormSection title={title} description={description} error={error}>
      <div className="grid max-w-3xl gap-3">
        <nav aria-label="Folder" className="flex flex-wrap items-center gap-1 text-sm">
          <RowAction onClick={() => setDir("")} className="font-medium">
            {scope}
          </RowAction>
          {crumbs.map((c, i) => (
            <span key={i} className="inline-flex items-center gap-1">
              <ChevronRight className="size-3 text-muted-foreground" />
              <RowAction onClick={() => setDir(crumbs.slice(0, i + 1).join("/"))}>{c}</RowAction>
            </span>
          ))}
        </nav>

        {entries === null ? (
          <ListSkeleton rows={2} />
        ) : entries.length === 0 ? (
          <EmptyState title="Nothing here yet">{newFileHint}</EmptyState>
        ) : (
          <ul className="divide-y rounded-xl border bg-card">
            {entries.map((e) => (
              <li key={e.path} className="flex items-center gap-2 px-3 py-1.5">
                <button
                  type="button"
                  className="focus-ring flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded text-left text-sm"
                  onClick={() => (e.kind === "directory" ? (setOpen(null), setDir(e.path)) : openFile(e.path))}
                >
                  {e.kind === "directory" ? <Folder className="size-4 shrink-0 text-muted-foreground" /> : <File className="size-4 shrink-0 text-muted-foreground" />}
                  <span className="truncate">{e.name}</span>
                  {e.kind === "file" && <span className="ml-auto shrink-0 text-xs text-muted-foreground">{e.size.toLocaleString()} B</span>}
                </button>
                <RowAction tone="destructive" onClick={() => setPendingDelete(e)}>
                  Delete
                </RowAction>
              </li>
            ))}
          </ul>
        )}

        <div className="flex gap-2">
          <Input
            aria-label="New file name"
            placeholder={dir ? `New file in ${dir}` : "New file name"}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && create()}
          />
          <Button size="sm" variant="outline" onClick={create} disabled={!newName.trim() || !chatId} className="h-9">
            <Plus /> Add
          </Button>
        </div>

        {open && (
          <div className="grid gap-2 rounded-xl border bg-card p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <code className="text-xs break-all">{open.path}</code>
              <div className="flex items-center gap-2">
                {dirty && <span className="text-xs text-muted-foreground">Unsaved changes</span>}
                <Button size="sm" onClick={save} disabled={!dirty || saving}>
                  Save
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setOpen(null)}>
                  Close
                </Button>
              </div>
            </div>
            <Textarea
              aria-label={`Contents of ${open.path}`}
              value={open.text}
              onChange={(e) => setOpen({ ...open, text: e.target.value })}
              className="min-h-64 font-mono text-xs"
              spellCheck={false}
            />
          </div>
        )}
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        title={pendingDelete?.kind === "directory" ? "Delete folder" : "Delete file"}
        description={`Delete "${pendingDelete?.path}"? It can't be recovered.`}
        confirmLabel="Delete"
        destructive
        onConfirm={remove}
        onCancel={() => setPendingDelete(null)}
      />
      <Notice>{chatId === null && !error ? "Opening the workspace…" : ""}</Notice>
    </FormSection>
  );
}
