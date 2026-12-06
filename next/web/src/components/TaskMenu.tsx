// The task's menu: Stop, Compact, Move to another project, and Delete.
import { useState } from "react";
import { FolderInput, Minimize2, Square, Trash2, Check } from "lucide-react";
import type { Impact, ProjectSummary } from "@cortex/shared";
import { DeleteConfirm } from "./DeleteConfirm.tsx";
import { useToast } from "./Toaster.tsx";
import { MenuButton, MenuItem, MenuSeparator, SubMenu, menuDanger, menuItem } from "./Menu.tsx";

export function TaskMenu(o: {
  taskId: string;
  path: string;
  live: boolean;
  /** Omitted for a child task, which moves with its parent. */
  move?: { projects: ProjectSummary[]; current: string; onMove: (projectId: string) => Promise<void> };
  onStop: () => Promise<void>;
  onCompact: () => Promise<{ compacted: boolean; reason?: string }>;
  onDelete: (opts: { archiveNotes: boolean }) => Promise<void>;
  impact?: Impact;
}) {
  const [confirm, setConfirm] = useState(false);
  const [compacting, setCompacting] = useState(false);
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
        {o.move && o.move.projects.length > 1 && (
          <SubMenu label="Move to" icon={<FolderInput size={16} strokeWidth={1.75} aria-hidden />}>
            {o.move.projects.map((p) => (
              <MenuItem
                key={p.id}
                className={menuItem}
                disabled={p.id === o.move!.current}
                onClick={() =>
                  void o.move!.onMove(p.id).then(
                    () => toast.add({ title: `Moved to ${p.isHome ? "Home" : p.name}` }),
                    failed("Move failed"),
                  )
                }
              >
                <span className="flex-1 truncate">{p.isHome ? "Home" : p.name}</span>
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
      <DeleteConfirm kind="task" id={o.taskId} path={o.path} open={confirm} onOpenChange={setConfirm} onConfirm={o.onDelete} {...(o.impact ? { impact: o.impact } : {})} />
    </>
  );
}
