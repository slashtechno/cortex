// The task's menu: Stop run, Hide steps, Rename, Follow up later, Files, the notes and skills it loaded, Export, Move to another project, and Delete.
import { useState } from "react";
import { BookMarked, CalendarClock, Check, CircleStop, Download, EyeOff, Folder, FolderInput, Globe, Pencil, Trash2 } from "lucide-react";
import { MAX_TITLE } from "@cortex/shared";
import { Dialog } from "./Form.tsx";
import { useStop } from "./JobLog.tsx";
import { NameDialog } from "./NameDialog.tsx";
import { FollowUpForm } from "./FollowUpForm.tsx";
import { DeleteConfirm } from "./DeleteConfirm.tsx";
import { ExportDialog } from "./ExportDialog.tsx";
import { MoveDialog } from "./MoveDialog.tsx";
import { MenuButton, MenuItem, MenuSeparator, menuDanger, menuItem } from "./Menu.tsx";

export function TaskMenu(o: {
  taskId: string;
  path: string;
  live: boolean;
  /** The project it can move from; omitted for a child task, which moves with its parent, and with nowhere to go. */
  moveFrom?: string;
  onDeleted: () => void;
  rename?: { title: string; onRename: (title: string) => Promise<void> };
  /** Opens the task's folder beside the conversation. */
  onFiles?: () => void;
  onBrowser: () => void;
  /** Tool calls and reasoning hidden from the log. */
  zen: { on: boolean; onChange: (on: boolean) => void };
  /** Opens the notes and skills the task loaded. */
  onLoaded: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [followUp, setFollowUp] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [moving, setMoving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const stop = useStop({ ids: [o.taskId] });

  return (
    <>
      <MenuButton label="Task menu">
        <MenuItem className={menuItem} disabled={!o.live || stop.isPending} onClick={() => stop.mutate()}>
          <CircleStop size={16} strokeWidth={1.75} aria-hidden /> Stop run
        </MenuItem>
        <MenuSeparator />
        <MenuItem className={menuItem} onClick={() => o.zen.onChange(!o.zen.on)}>
          <EyeOff size={16} strokeWidth={1.75} aria-hidden />
          <span className="flex-1">Hide steps</span>
          {o.zen.on && <Check size={16} strokeWidth={1.75} aria-label="On" />}
        </MenuItem>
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
        <MenuItem className={menuItem} onClick={o.onBrowser}>
          <Globe size={16} strokeWidth={1.75} aria-hidden /> Browser
        </MenuItem>
        <MenuItem className={menuItem} onClick={o.onLoaded}>
          <BookMarked size={16} strokeWidth={1.75} aria-hidden /> Loaded notes and skills
        </MenuItem>
        <MenuItem className={menuItem} onClick={() => setExporting(true)}>
          <Download size={16} strokeWidth={1.75} aria-hidden /> Export
        </MenuItem>
        {o.moveFrom && (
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
        <NameDialog onOpenChange={setRenaming} title="Rename task" label="Task name" initial={o.rename.title} action="Rename" maxLength={MAX_TITLE} onSave={o.rename.onRename} />
      )}
      {o.moveFrom && <MoveDialog tasks={[{ id: o.taskId, projectId: o.moveFrom }]} open={moving} onOpenChange={setMoving} />}
      <ExportDialog taskId={o.taskId} open={exporting} onOpenChange={setExporting} />
      <Dialog open={followUp} onOpenChange={setFollowUp} title="Follow up later">
        {followUp && <FollowUpForm taskId={o.taskId} onDone={() => setFollowUp(false)} />}
      </Dialog>
      <DeleteConfirm what={{ tasks: [o.taskId] }} path={o.path} open={confirm} onOpenChange={setConfirm} onDeleted={o.onDeleted} />
    </>
  );
}
