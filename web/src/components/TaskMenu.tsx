// The task's menu: Stop run, Hide steps, Rename, Follow up later, Files, the notes and skills it loaded, Move to another project, and Delete.
import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { BookMarked, CalendarClock, Check, CircleStop, EyeOff, Folder, FolderInput, Globe, Pencil, Trash2 } from "lucide-react";
import type { ProjectSummary } from "@cortex/shared";
import { Button, Dialog, errorText, FormError } from "./Form.tsx";
import { NameDialog } from "./NameDialog.tsx";
import { NAME_CHARS } from "./InlineName.tsx";
import { FollowUpForm } from "./FollowUpForm.tsx";
import { DeleteConfirm } from "./DeleteConfirm.tsx";
import { useToast } from "./Toaster.tsx";
import { MenuButton, MenuItem, MenuSeparator, menuDanger, menuItem } from "./Menu.tsx";
import { ProjectPicker } from "./ProjectPicker.tsx";
import { projectLabel } from "../lib/ownership.ts";

export function TaskMenu(o: {
  taskId: string;
  path: string;
  live: boolean;
  /** Omitted for a child task, which moves with its parent. */
  move?: { projects: ProjectSummary[]; current: string; onMove: (projectId: string) => Promise<void> };
  onStop: () => Promise<void>;
  onDelete: (opts: { deleteNotes: boolean }) => Promise<void>;
  rename?: { title: string; onRename: (title: string) => Promise<void> };
  /** Opens the task's folder beside the conversation. */
  onFiles?: () => void;
  onBrowser?: () => void;
  /** Tool calls and reasoning hidden from the log. */
  zen?: { on: boolean; onChange: (on: boolean) => void };
  /** Opens the notes and skills the task loaded. */
  onLoaded?: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [followUp, setFollowUp] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [moving, setMoving] = useState(false);
  const toast = useToast();
  const failed = (title: string) => (e: unknown) => toast.add({ title, description: errorText(e), type: "error" });

  return (
    <>
      <MenuButton label="Task menu">
        <MenuItem className={menuItem} disabled={!o.live} onClick={() => void o.onStop().catch(failed("Stop failed"))}>
          <CircleStop size={16} strokeWidth={1.75} aria-hidden /> Stop run
        </MenuItem>
        <MenuSeparator />
        {o.zen && (
          <MenuItem className={menuItem} onClick={() => o.zen!.onChange(!o.zen!.on)}>
            <EyeOff size={16} strokeWidth={1.75} aria-hidden />
            <span className="flex-1">Hide steps</span>
            {o.zen.on && <Check size={16} strokeWidth={1.75} aria-label="On" />}
          </MenuItem>
        )}
        {o.rename && (
          <MenuItem className={menuItem} onClick={() => setRenaming(true)}>
            <Pencil size={16} strokeWidth={1.75} aria-hidden /> Rename
          </MenuItem>
        )}
        <MenuItem className={menuItem} onClick={() => setFollowUp(true)}>
          <CalendarClock size={16} strokeWidth={1.75} aria-hidden /> Follow up later
        </MenuItem>
        {o.onFiles && (
          <MenuItem className={menuItem} onClick={o.onFiles}>
            <Folder size={16} strokeWidth={1.75} aria-hidden /> Files
          </MenuItem>
        )}
        {o.onBrowser && (
          <MenuItem className={menuItem} onClick={o.onBrowser}>
            <Globe size={16} strokeWidth={1.75} aria-hidden /> Browser
          </MenuItem>
        )}
        {o.onLoaded && (
          <MenuItem className={menuItem} onClick={o.onLoaded}>
            <BookMarked size={16} strokeWidth={1.75} aria-hidden /> Loaded notes and skills
          </MenuItem>
        )}
        {o.move && o.move.projects.length > 1 && (
          <MenuItem className={menuItem} onClick={() => setMoving(true)}>
            <FolderInput size={16} strokeWidth={1.75} aria-hidden /> Move to
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuItem className={menuDanger} onClick={() => setConfirm(true)}>
          <Trash2 size={16} strokeWidth={1.75} aria-hidden /> Delete
        </MenuItem>
      </MenuButton>
      {renaming && o.rename && (
        <NameDialog open onOpenChange={setRenaming} title="Rename task" label="Task name" initial={o.rename.title} action="Rename" maxLength={NAME_CHARS} onSave={o.rename.onRename} />
      )}
      <Dialog open={moving} onOpenChange={setMoving} title="Move task">
        {moving && o.move && <MoveForm {...o.move} onDone={() => setMoving(false)} />}
      </Dialog>
      <Dialog open={followUp} onOpenChange={setFollowUp} title="Follow up later">
        {followUp && <FollowUpForm taskId={o.taskId} onDone={() => setFollowUp(false)} />}
      </Dialog>
      <DeleteConfirm kind="task" id={o.taskId} path={o.path} open={confirm} onOpenChange={setConfirm} onConfirm={o.onDelete} />
    </>
  );
}

/** The project to move the task to, from a searchable list. */
function MoveForm({ projects, current, onMove, onDone }: { projects: ProjectSummary[]; current: string; onMove: (projectId: string) => Promise<void>; onDone: () => void }) {
  const [to, setTo] = useState("");
  const toast = useToast();
  const others = projects.filter((p) => p.id !== current);
  const move = useMutation({
    mutationFn: async () => {
      const p = others.find((x) => x.id === to);
      if (!p) throw new Error("Choose a project.");
      await onMove(p.id);
      toast.add({ title: `Moved to ${projectLabel(p)}` });
      onDone();
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    move.mutate();
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <ProjectPicker label="Project" value={to} onChange={setTo} projects={others} />
      <FormError error={move.error} />
      <div className="flex justify-end gap-2">
        <Button variant="quiet" onClick={onDone}>
          Cancel
        </Button>
        <Button variant="primary" type="submit" disabled={move.isPending || !to}>
          {move.isPending ? "Moving" : "Move"}
        </Button>
      </div>
    </form>
  );
}
