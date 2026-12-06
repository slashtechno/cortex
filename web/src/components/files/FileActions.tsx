// What can be done to a file or a plain folder: Download, Rename, Move to, Copy to and Move to Trash, each with its dialog.
import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Copy, Download, FolderInput, Pencil, Trash2 } from "lucide-react";
import type { ProjectSummary, TaskSummary } from "@cortex/shared";
import { ApiError, api } from "../../lib/api.ts";
import { baseName, filePath, parent } from "../../lib/files.ts";
import { Confirm } from "../Confirm.tsx";
import { Button, Dialog, Field, TextInput } from "../Form.tsx";
import { MenuButton, MenuItem, MenuSeparator, menuDanger, menuItem } from "../Menu.tsx";
import { FolderPicker } from "./FolderPicker.tsx";

/** A name clash reads the same wherever it happens. */
export const fileError = (e: unknown, name: string) => (e instanceof ApiError && e.status === 409 ? `${name} already exists there.` : e instanceof Error ? e.message : String(e));

export function useFilesChanged() {
  const qc = useQueryClient();
  return () => Promise.all([qc.invalidateQueries({ queryKey: ["files"] }), qc.invalidateQueries({ queryKey: ["trash"] })]);
}

/** One text field in a dialog: a new name for a file, or a new folder's name. */
export function NameDialog(o: { open: boolean; onOpenChange: (open: boolean) => void; title: string; label: string; initial?: string; action: string; onSave: (name: string) => Promise<void> }) {
  const [name, setName] = useState(o.initial ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = name.trim();
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!clean || clean.includes("/")) return setError("A name cannot be empty or contain /.");
    setBusy(true);
    setError(null);
    try {
      await o.onSave(clean);
      o.onOpenChange(false);
    } catch (err) {
      setError(fileError(err, clean));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={o.open} onOpenChange={o.onOpenChange} title={o.title}>
      <form onSubmit={submit} className="grid gap-4">
        <Field label={o.label} error={error}>
          {(id, d) => <TextInput id={id} aria-describedby={d} autoFocus value={name} onChange={(e) => (setName(e.target.value), setError(null))} maxLength={200} invalid={!!error} />}
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="quiet" onClick={() => o.onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={busy || !clean || clean === o.initial}>
            {o.action}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Choose a folder, then move or copy the item into it. */
function PlaceDialog({ path, isDir, verb, onClose, onDone }: { path: string; isDir: boolean; verb: "move" | "copy"; onClose: () => void; onDone?: (to: string) => void }) {
  const changed = useFilesChanged();
  const name = baseName(path);
  const [to, setTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function go() {
    if (!to) return;
    setBusy(true);
    setError(null);
    try {
      const dest = `${to}/${name}`;
      await (verb === "move" ? api.moveFile(path, dest) : api.copyFile(path, dest));
      await changed();
      onDone?.(dest);
      onClose();
    } catch (e) {
      setError(fileError(e, name));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`${verb === "move" ? "Move" : "Copy"} ${name}`}>
      <div className="grid gap-4">
        <FolderPicker value={to} onChange={(p) => (setTo(p), setError(null))} {...(isDir ? { exclude: path } : {})} />
        {error && (
          <p role="alert" className="text-2 text-fail">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy || !to || (verb === "move" && to === parent(path))} onClick={() => void go()}>
            {verb === "move" ? "Move here" : "Copy here"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

type Open = "rename" | "move" | "copy" | "trash" | null;

/** `onMoved`: the item now lives at another path (or, with null, is gone). */
export function FileMenu({ path, isDir, projects, tasks, onMoved }: { path: string; isDir: boolean; projects: ProjectSummary[]; tasks: TaskSummary[]; onMoved?: (to: string | null) => void }) {
  const changed = useFilesChanged();
  const [open, setOpen] = useState<Open>(null);
  const name = baseName(path);
  return (
    <>
      <MenuButton label={`${name} menu`} size="sm">
        {!isDir && (
          <MenuItem className={menuItem} render={<a href={api.rawUrl(path, true)} download />}>
            <Download size={16} strokeWidth={1.75} aria-hidden /> Download
          </MenuItem>
        )}
        <MenuItem className={menuItem} onClick={() => setOpen("rename")}>
          <Pencil size={16} strokeWidth={1.75} aria-hidden /> Rename
        </MenuItem>
        <MenuItem className={menuItem} onClick={() => setOpen("move")}>
          <FolderInput size={16} strokeWidth={1.75} aria-hidden /> Move to
        </MenuItem>
        <MenuItem className={menuItem} onClick={() => setOpen("copy")}>
          <Copy size={16} strokeWidth={1.75} aria-hidden /> Copy to
        </MenuItem>
        <MenuSeparator />
        <MenuItem className={menuDanger} onClick={() => setOpen("trash")}>
          <Trash2 size={16} strokeWidth={1.75} aria-hidden /> Move to Trash
        </MenuItem>
      </MenuButton>
      {open === "rename" && (
        <NameDialog
          open
          onOpenChange={(o) => !o && setOpen(null)}
          title={`Rename ${name}`}
          label="Name"
          initial={name}
          action="Rename"
          onSave={async (next) => {
            const to = `${parent(path)}/${next}`;
            await api.moveFile(path, to);
            await changed();
            onMoved?.(to);
          }}
        />
      )}
      {(open === "move" || open === "copy") && <PlaceDialog path={path} isDir={isDir} verb={open} onClose={() => setOpen(null)} {...(open === "move" && onMoved ? { onDone: onMoved } : {})} />}
      <Confirm
        open={open === "trash"}
        onOpenChange={(o) => !o && setOpen(null)}
        title="Move to Trash"
        path={filePath(path, projects, tasks)}
        detail="You can restore it from Trash."
        action="Move to Trash"
        onConfirm={async () => {
          await api.trashFile(path);
          await changed();
          onMoved?.(null);
        }}
      />
    </>
  );
}
