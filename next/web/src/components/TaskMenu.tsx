// The task's menu: Stop, Compact and Delete. Menus scale from their trigger.
import { useState } from "react";
import { Menu } from "@base-ui/react/menu";
import { Ellipsis, Minimize2, Square, Trash2 } from "lucide-react";
import { Confirm } from "./Confirm.tsx";
import { useToast } from "./Toaster.tsx";

const base = "flex h-[var(--row)] cursor-default items-center gap-2.5 rounded-1 px-2.5 text-3 outline-none select-none data-[highlighted]:bg-ink-wash data-[disabled]:text-ink-3";
const item = `${base} text-ink`;

export function TaskMenu(o: { path: string; live: boolean; onStop: () => Promise<void>; onCompact: () => Promise<{ compacted: boolean; reason?: string }>; onDelete: () => Promise<void> }) {
  const [confirm, setConfirm] = useState(false);
  const [compacting, setCompacting] = useState(false);
  const toast = useToast();

  async function compact() {
    setCompacting(true);
    try {
      const r = await o.onCompact();
      toast.add(r.compacted ? { title: "Context compacted", description: "Earlier turns are now one summary." } : { title: "Nothing compacted", description: r.reason });
    } catch (e) {
      toast.add({ title: "Compaction failed", description: e instanceof Error ? e.message : String(e), type: "error" });
    } finally {
      setCompacting(false);
    }
  }

  return (
    <>
      <Menu.Root>
        <Menu.Trigger aria-label="Task menu" className="press inline-flex size-9 items-center justify-center rounded-1 text-ink-2 data-[popup-open]:bg-ink-wash">
          <Ellipsis size={18} strokeWidth={1.75} aria-hidden />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner sideOffset={4} align="end" className="z-40 outline-none">
            <Menu.Popup className="min-w-48 origin-[var(--transform-origin)] rounded-2 border border-rule-strong bg-raised p-1 shadow-float outline-none transition-[opacity,scale] duration-[var(--dur-fast)] ease-[var(--ease-out)] data-[ending-style]:scale-96 data-[ending-style]:opacity-0 data-[ending-style]:duration-[var(--dur-instant)] data-[starting-style]:scale-96 data-[starting-style]:opacity-0">
              <Menu.Item className={item} disabled={!o.live} onClick={() => void o.onStop().catch((e) => toast.add({ title: "Stop failed", description: String(e?.message ?? e), type: "error" }))}>
                <Square size={16} strokeWidth={1.75} aria-hidden /> Stop
              </Menu.Item>
              <Menu.Item className={item} disabled={o.live || compacting} onClick={() => void compact()}>
                <Minimize2 size={16} strokeWidth={1.75} aria-hidden /> {compacting ? "Compacting" : "Compact"}
              </Menu.Item>
              <Menu.Separator className="mx-1 my-1 h-px bg-rule" />
              <Menu.Item className={`${base} text-fail`} onClick={() => setConfirm(true)}>
                <Trash2 size={16} strokeWidth={1.75} aria-hidden /> Delete
              </Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      <Confirm open={confirm} onOpenChange={setConfirm} title="Delete task" path={o.path} detail="Deletes the task, its log and its runs. This cannot be undone." action="Delete" onConfirm={o.onDelete} />
    </>
  );
}
