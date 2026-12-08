// The task's menu: Stop, Compact, the approval mode, Hide steps, Rename, Follow up later, Files, Move to another project, and Delete.
import { useState, type FormEvent } from "react";
import { CalendarClock, Check, EyeOff, Folder, FolderInput, Globe, Minimize2, Pencil, Square, Trash2 } from "lucide-react";
import type { Impact, Mode, ProjectSummary } from "@cortex/shared";
import { Button, Dialog, errorText } from "./Form.tsx";
import { InlineName } from "./InlineName.tsx";
import { FollowUpForm } from "./FollowUpForm.tsx";
import { DeleteConfirm } from "./DeleteConfirm.tsx";
import { useToast } from "./Toaster.tsx";
import { MenuButton, MenuGroupLabel, MenuItem, MenuSeparator, menuDanger, menuItem } from "./Menu.tsx";
import { ProjectPicker } from "./ProjectPicker.tsx";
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
  /** Opens the task's folder beside the conversation. */
  onFiles?: () => void;
  onBrowser?: () => void;
  /** Tool calls and reasoning hidden from the log. */
  zen?: { on: boolean; onChange: (on: boolean) => void };
  impact?: Impact;
}) {
  const [confirm, setConfirm] = useState(false);
  const [compacting, setCompacting] = useState(false);
  const [followUp, setFollowUp] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [moving, setMoving] = useState(false);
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
      <Dialog open={renaming} onOpenChange={setRenaming} title="Rename task">
        {renaming && o.rename && <InlineName label="Task name" initial={o.rename.title} onSave={o.rename.onRename} onDone={() => setRenaming(false)} />}
      </Dialog>
      <Dialog open={moving} onOpenChange={setMoving} title="Move task">
        {moving && o.move && <MoveForm {...o.move} onDone={() => setMoving(false)} />}
      </Dialog>
      <Dialog open={followUp} onOpenChange={setFollowUp} title="Follow up later">
        {followUp && <FollowUpForm taskId={o.taskId} onDone={() => setFollowUp(false)} />}
      </Dialog>
      <DeleteConfirm kind="task" id={o.taskId} path={o.path} open={confirm} onOpenChange={setConfirm} onConfirm={o.onDelete} {...(o.impact ? { impact: o.impact } : {})} />
    </>
  );
}

/** The project to move the task to, from a searchable list. */
function MoveForm({ projects, current, onMove, onDone }: { projects: ProjectSummary[]; current: string; onMove: (projectId: string) => Promise<void>; onDone: () => void }) {
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const others = projects.filter((p) => p.id !== current);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const p = others.find((x) => x.id === to);
    if (!p) return setError("Choose a project.");
    setBusy(true);
    setError(null);
    try {
      await onMove(p.id);
      toast.add({ title: `Moved to ${projectLabel(p)}` });
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <ProjectPicker label="Project" value={to} onChange={setTo} projects={others} />
      {error && (
        <p role="alert" className="text-2 text-fail">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="quiet" onClick={onDone}>
          Cancel
        </Button>
        <Button variant="primary" type="submit" disabled={busy || !to}>
          {busy ? "Moving" : "Move"}
        </Button>
      </div>
    </form>
  );
}
