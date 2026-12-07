// The task's menu: Stop, Compact, the approval mode, Rename, Follow up later, Files, Move to another project, and Delete.
import { useState } from "react";
import { Link } from "react-router";
import { CalendarClock, Check, Folder, FolderInput, Minimize2, Pencil, Square, Trash2 } from "lucide-react";
import type { Impact, Mode, ProjectSummary } from "@cortex/shared";
import { Dialog } from "./Form.tsx";
import { InlineName } from "./InlineName.tsx";
import { FollowUpForm } from "./FollowUpForm.tsx";
import { DeleteConfirm } from "./DeleteConfirm.tsx";
import { useToast } from "./Toaster.tsx";
import { MenuButton, MenuGroupLabel, MenuItem, MenuSeparator, SubMenu, menuDanger, menuItem } from "./Menu.tsx";
import { projectLabel } from "../lib/ownership.ts";

const MODES: { value: Mode; label: string; detail: string }[] = [
  { value: "strict", label: "Strict", detail: "Asks before every change" },
  { value: "auto", label: "Auto", detail: "Asks only when in doubt" },
];

export function TaskMenu(o: {
  taskId: string;
  path: string;
  live: boolean;
  /** Omitted for a child task, which moves with its parent. */
  move?: { projects: ProjectSummary[]; current: string; onMove: (projectId: string) => Promise<void> };
  onStop: () => Promise<void>;
  onCompact: () => Promise<{ compacted: boolean; reason?: string }>;
  onDelete: (opts: { deleteNotes: boolean }) => Promise<void>;
  rename?: { title: string; onRename: (title: string) => Promise<void> };
  mode?: { value: Mode; onChange: (m: Mode) => Promise<unknown> };
  /** The task's folder under projects/, opened in Files. */
  folder?: string;
  impact?: Impact;
}) {
  const [confirm, setConfirm] = useState(false);
  const [compacting, setCompacting] = useState(false);
  const [followUp, setFollowUp] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const toast = useToast();
  const failed = (title: string) => (e: unknown) => toast.add({ title, description: e instanceof Error ? e.message : String(e), type: "error" });

  async function compact() {
    setCompacting(true);
    try {
      const r = await o.onCompact();
      toast.add(r.compacted ? { title: "Context compacted", description: "Earlier turns are now one summary." } : { title: "Nothing compacted", description: r.reason });
    } catch (e) {
      failed("Compaction failed")(e);
    } finally {
      setCompacting(false);
    }
  }

  return (
    <>
      <MenuButton label="Task menu">
        <MenuItem className={menuItem} disabled={!o.live} onClick={() => void o.onStop().catch(failed("Stop failed"))}>
          <Square size={16} strokeWidth={1.75} aria-hidden /> Stop
        </MenuItem>
        <MenuItem className={menuItem} disabled={o.live || compacting} onClick={() => void compact()}>
          <Minimize2 size={16} strokeWidth={1.75} aria-hidden /> {compacting ? "Compacting" : "Compact"}
        </MenuItem>
        {o.mode && (
          <>
            <MenuSeparator />
            <MenuGroupLabel>approvals</MenuGroupLabel>
            {MODES.map((m) => (
              <MenuItem key={m.value} className={menuItem} onClick={() => void o.mode!.onChange(m.value).catch(failed("Could not change the mode"))}>
                <span className="inline-flex size-4 shrink-0 items-center justify-center">{o.mode!.value === m.value && <Check size={14} strokeWidth={1.75} aria-hidden />}</span>
                <span>
                  {m.label}
                  <span className="block text-1 text-ink-3">{m.detail}</span>
                </span>
              </MenuItem>
            ))}
          </>
        )}
        <MenuSeparator />
        {o.rename && (
          <MenuItem className={menuItem} onClick={() => setRenaming(true)}>
            <Pencil size={16} strokeWidth={1.75} aria-hidden /> Rename
          </MenuItem>
        )}
        <MenuItem className={menuItem} onClick={() => setFollowUp(true)}>
          <CalendarClock size={16} strokeWidth={1.75} aria-hidden /> Follow up later
        </MenuItem>
        {o.folder && (
          <MenuItem className={menuItem} render={<Link to={`/files?open=${encodeURIComponent(o.folder)}`} />}>
            <Folder size={16} strokeWidth={1.75} aria-hidden /> Files
          </MenuItem>
        )}
        {o.move && o.move.projects.length > 1 && (
          <SubMenu label="Move to" icon={<FolderInput size={16} strokeWidth={1.75} aria-hidden />}>
            {o.move.projects.map((p) => (
              <MenuItem
                key={p.id}
                className={menuItem}
                disabled={p.id === o.move!.current}
                onClick={() => void o.move!.onMove(p.id).then(() => toast.add({ title: `Moved to ${projectLabel(p)}` }), failed("Move failed"))}
              >
                <span className="flex-1 truncate">{projectLabel(p)}</span>
                {p.id === o.move!.current && <Check size={16} strokeWidth={1.75} aria-hidden />}
              </MenuItem>
            ))}
          </SubMenu>
        )}
        <MenuSeparator />
        <MenuItem className={menuDanger} onClick={() => setConfirm(true)}>
          <Trash2 size={16} strokeWidth={1.75} aria-hidden /> Delete
        </MenuItem>
      </MenuButton>
      <Dialog open={renaming} onOpenChange={setRenaming} title="Rename task">
        {renaming && o.rename && <InlineName label="Task name" initial={o.rename.title} onSave={o.rename.onRename} onDone={() => setRenaming(false)} />}
      </Dialog>
      <Dialog open={followUp} onOpenChange={setFollowUp} title="Follow up later">
        {followUp && <FollowUpForm taskId={o.taskId} onDone={() => setFollowUp(false)} />}
      </Dialog>
      <DeleteConfirm kind="task" id={o.taskId} path={o.path} open={confirm} onOpenChange={setConfirm} onConfirm={o.onDelete} {...(o.impact ? { impact: o.impact } : {})} />
    </>
  );
}
