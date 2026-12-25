// What can be done to a file or a plain folder: Download, Rename, Move to, Copy to and Move to Trash, each with its dialog.
import { NameDialog } from "../NameDialog.tsx";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Copy, Download, FolderInput, Pencil, Trash2 } from "lucide-react";
import type { ProjectSummary, TaskSummary } from "@cortex/shared";
import { ApiError, api } from "../../lib/api.ts";
import { baseName, filePath, parent } from "../../lib/files.ts";
import { Confirm } from "../Confirm.tsx";
import { Dialog, errorText, FormActions, FormError } from "../Form.tsx";
import { MenuButton, MenuItem, MenuSeparator, menuDanger, menuItem } from "../Menu.tsx";
import { MiddleTruncate } from "../MiddleTruncate.tsx";
import { FolderPicker } from "./FolderPicker.tsx";

/** A name clash reads the same wherever it happens. */
export const fileError = (e: unknown, name: string) => (e instanceof ApiError && e.status === 409 ? `${name} already exists there.` : errorText(e));

export function useFilesChanged() {
  const qc = useQueryClient();
  return () => Promise.all([qc.invalidateQueries({ queryKey: ["files"] }), qc.invalidateQueries({ queryKey: ["trash"] })]);
}

// File and folder names: at most this long, and never a path.
export const FILE_NAME_CHARS = 200;
export const fileName = (save: (name: string) => Promise<void>) => async (name: string) => {
  if (name.includes("/")) throw new Error("A name cannot be empty or contain /.");
  await save(name);
};

/** Choose a folder, then move or copy the item into it. */
function PlaceDialog({ path, isDir, verb, onClose, onDone }: { path: string; isDir: boolean; verb: "move" | "copy"; onClose: () => void; onDone?: (to: string) => void }) {
  const changed = useFilesChanged();
  const name = baseName(path);
  const [to, setTo] = useState<string | null>(null);
  const place = useMutation({
    mutationFn: async (to: string) => {
      const dest = `${to}/${name}`;
      await (verb === "move" ? api.moveFile(path, dest) : api.copyFile(path, dest));
      await changed();
      onDone?.(dest);
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={verb === "move" ? "Move to" : "Copy to"}>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (to) place.mutate(to);
        }}
      >
        <MiddleTruncate text={name} className="-mt-3 font-mono text-1 text-ink-3" />
        <fieldset disabled={place.isPending} className="min-w-0">
          <FolderPicker value={to} onChange={(p) => (setTo(p), place.reset())} exclude={isDir ? path : undefined} />
        </fieldset>
        <FormError error={place.error && fileError(place.error, name)} />
        <FormActions
          submit={verb === "move" ? "Move here" : "Copy here"}
          busy={verb === "move" ? "Moving" : "Copying"}
          pending={place.isPending}
          disabled={!to || (verb === "move" && to === parent(path))}
          onCancel={onClose}
        />
      </form>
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
          onOpenChange={(o) => !o && setOpen(null)}
          title={isDir ? "Rename folder" : "Rename file"}
          label="Name"
          initial={name}
          action="Rename"
          maxLength={FILE_NAME_CHARS}
          errorOf={fileError}
          onSave={fileName(async (next) => {
            const to = `${parent(path)}/${next}`;
            await api.moveFile(path, to);
            await changed();
            onMoved?.(to);
          })}
        />
      )}
      {(open === "move" || open === "copy") && <PlaceDialog path={path} isDir={isDir} verb={open} onClose={() => setOpen(null)} onDone={open === "move" ? onMoved : undefined} />}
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
