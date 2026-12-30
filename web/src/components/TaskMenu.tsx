// The task's menu: Stop run, Mark unread, Hide steps, Rename, Scheduled, Files, the memories and skills it loaded, Export, Move to another project, and Delete.
import { useState } from "react";
import { BookMarked, CalendarClock, Check, CircleStop, Download, EyeOff, Folder, FolderInput, Globe, Mail, Pencil, Trash2 } from "lucide-react";
import { MAX_TITLE } from "@cortex/shared";
import { useStop } from "./JobLog.tsx";
import { NameDialog } from "./NameDialog.tsx";
import { DeleteConfirm } from "./DeleteConfirm.tsx";
import { ExportDialog } from "./ExportDialog.tsx";
import { MoveDialog } from "./MoveDialog.tsx";
import { MenuButton, MenuItem, MenuSeparator, menuDanger, menuItem } from "./Menu.tsx";

export function TaskMenu(o: {
  taskId: string;
  path: string;
  live: boolean;
  /** The project it can move from; omitted for a child task, which moves with its parent. */
  moveFrom?: string;
  onDeleted: () => void | Promise<void>;
  rename?: { title: string; onRename: (title: string) => Promise<void> };
  /** Omitted while there is no result to come back to. */
  onUnread?: () => void;
  /** Opens the task's folder beside the conversation. */
  onFiles?: () => void;
  onBrowser: () => void;
  /** Opens the task's schedules, where another is set. */
  onScheduled: () => void;
  /** Tool calls and reasoning hidden from the log. */
  zen: { on: boolean; onChange: (on: boolean) => void };
  /** Opens the memories and skills the task loaded. */
  onLoaded: () => void;
}) {
  const [open, setOpen] = useState<"rename" | "export" | "move" | "delete" | null>(null);
  const close = (o: boolean) => !o && setOpen(null);
  const stop = useStop({ ids: [o.taskId] });

  return (
    <>
      <MenuButton label="Task menu">
        <MenuItem className={menuItem} disabled={!o.live || stop.isPending} onClick={() => stop.mutate()}>
          <CircleStop size={16} strokeWidth={1.75} aria-hidden /> Stop run
        </MenuItem>
        <MenuSeparator />
        {o.onUnread && (
          <MenuItem className={menuItem} onClick={o.onUnread}>
            <Mail size={16} strokeWidth={1.75} aria-hidden /> Mark unread
          </MenuItem>
        )}
        <MenuItem className={menuItem} onClick={() => o.zen.onChange(!o.zen.on)}>
          <EyeOff size={16} strokeWidth={1.75} aria-hidden />
          <span className="flex-1">Hide steps</span>
          {o.zen.on && <Check size={16} strokeWidth={1.75} aria-label="On" />}
        </MenuItem>
        {o.rename && (
          <MenuItem className={menuItem} onClick={() => setOpen("rename")}>
            <Pencil size={16} strokeWidth={1.75} aria-hidden /> Rename
          </MenuItem>
        )}
        <MenuItem className={menuItem} onClick={o.onScheduled}>
          <CalendarClock size={16} strokeWidth={1.75} aria-hidden /> Scheduled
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
          <BookMarked size={16} strokeWidth={1.75} aria-hidden /> Loaded memories and skills
        </MenuItem>
        <MenuItem className={menuItem} onClick={() => setOpen("export")}>
          <Download size={16} strokeWidth={1.75} aria-hidden /> Export
        </MenuItem>
        {o.moveFrom && (
          <MenuItem className={menuItem} onClick={() => setOpen("move")}>
            <FolderInput size={16} strokeWidth={1.75} aria-hidden /> Move to project
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuItem className={menuDanger} onClick={() => setOpen("delete")}>
          <Trash2 size={16} strokeWidth={1.75} aria-hidden /> Delete
        </MenuItem>
      </MenuButton>
      {open === "rename" && o.rename && (
        <NameDialog onOpenChange={close} title="Rename task" label="Task name" initial={o.rename.title} action="Rename" maxLength={MAX_TITLE} onSave={o.rename.onRename} />
      )}
      {o.moveFrom && <MoveDialog noun="task" items={[{ id: o.taskId, projectId: o.moveFrom }]} open={open === "move"} onOpenChange={close} />}
      <ExportDialog taskId={o.taskId} open={open === "export"} onOpenChange={close} />
      <DeleteConfirm what={{ tasks: [o.taskId] }} path={o.path} open={open === "delete"} onOpenChange={close} onDeleted={o.onDeleted} />
    </>
  );
}
