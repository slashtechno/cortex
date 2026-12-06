// What Cortex keeps an eye on: each wake's schedule, next run, last result and source, with Pause, Edit and Delete, and the forms for new ones.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellOff, Pause, Pencil, Play, Plus, RotateCw, Trash2 } from "lucide-react";
import type { WakeKind, WakeSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { ago } from "../lib/format.ts";
import { clock } from "../lib/time.ts";
import { Button, errorText } from "./Form.tsx";
import { Confirm } from "./Confirm.tsx";
import { Empty } from "./Page.tsx";
import { MenuButton, MenuItem, MenuSeparator, menuDanger, menuItem } from "./Menu.tsx";
import { useToast } from "./Toaster.tsx";
import { WakeForm } from "./WakeForm.tsx";

const NEW: { kind: WakeKind; label: string }[] = [
  { kind: "watch", label: "Watch for changes" },
  { kind: "routine", label: "Repeat on a schedule" },
  { kind: "follow-up", label: "Follow up once" },
];
const FORM_TITLE: Record<WakeKind, string> = { watch: "New watch", routine: "New routine", "follow-up": "Follow up" };
const FORM_DETAIL: Record<WakeKind, string> = {
  watch: "Checks a source and posts new items that match.",
  routine: "Runs an instruction on a schedule.",
  "follow-up": "Runs an instruction once, at a set time.",
};
const LAST: Record<NonNullable<WakeSummary["lastStatus"]>, string> = { surfaced: "Posted", quiet: "Nothing new", ran: "Ran", failed: "Failed" };

function source(w: WakeSummary): string | null {
  if (!w.source) return null;
  return w.source.tool === "web_fetch" ? String(w.source.args.url ?? "") : w.source.tool;
}

function WakeRow({ w, onEdit }: { w: WakeSummary; onEdit: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ["wakes"] });
  const failed = (title: string) => (e: unknown) => toast.add({ title, description: errorText(e), type: "error" });
  const src = source(w);
  return (
    <li className="border-b border-rule py-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-mono text-1 text-ink-3">
            {w.kind}
            {w.createdBy === "agent" && w.originTaskTitle ? ` · from ${w.originTaskTitle}` : ""}
          </p>
          <p className="truncate text-3 font-medium text-ink">{w.title}</p>
        </div>
        <MenuButton label={`${w.title} menu`}>
          <MenuItem className={menuItem} onClick={() => void api.updateWake(w.id, { enabled: !w.enabled }).then(refresh, failed("Could not change it"))}>
            {w.enabled ? <Pause size={16} strokeWidth={1.75} aria-hidden /> : <Play size={16} strokeWidth={1.75} aria-hidden />} {w.enabled ? "Pause" : "Resume"}
          </MenuItem>
          <MenuItem className={menuItem} onClick={() => void api.runWake(w.id).then(() => (refresh(), toast.add({ title: `Ran ${w.title}` })), failed("Run failed"))}>
            <RotateCw size={16} strokeWidth={1.75} aria-hidden /> Run now
          </MenuItem>
          <MenuItem className={menuItem} onClick={onEdit}>
            <Pencil size={16} strokeWidth={1.75} aria-hidden /> Edit
          </MenuItem>
          <MenuSeparator />
          <MenuItem className={menuDanger} onClick={() => setConfirm(true)}>
            <Trash2 size={16} strokeWidth={1.75} aria-hidden /> Delete
          </MenuItem>
        </MenuButton>
      </div>
      <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-2">
        <dt className="text-ink-3">When</dt>
        <dd className="text-ink-2">{w.scheduleText}</dd>
        <dt className="text-ink-3">Next</dt>
        <dd className="font-mono text-1 leading-5 text-ink-2 tabular-nums">{w.enabled && w.nextAt ? clock(w.nextAt) : w.enabled ? "Done" : "Paused"}</dd>
        {w.lastAt && (
          <>
            <dt className="text-ink-3">Last</dt>
            <dd className={w.lastStatus === "failed" ? "text-fail" : "text-ink-2"}>
              {w.lastStatus ? LAST[w.lastStatus] : ""} {ago(w.lastAt)}
              {w.lastResult && <span className="block break-words text-ink-3">{w.lastResult}</span>}
            </dd>
          </>
        )}
        {src && (
          <>
            <dt className="text-ink-3">Source</dt>
            <dd className="truncate font-mono text-1 leading-5 text-ink-2" title={src}>
              {src}
            </dd>
          </>
        )}
        <dt className="text-ink-3">To</dt>
        <dd className="flex items-center gap-1.5 text-ink-2">
          {w.target === "updates" ? "Updates" : w.target === "new_task" ? "A new task each time" : (w.targetTaskTitle ?? "A task")}
          {w.notify ? <Bell size={12} strokeWidth={1.75} aria-label="Notifies" /> : <BellOff size={12} strokeWidth={1.75} aria-label="No notifications" />}
        </dd>
      </dl>
      <Confirm
        open={confirm}
        onOpenChange={setConfirm}
        title={`Delete ${w.kind}`}
        path={w.title}
        detail={w.target === "new_task" ? "Stops it for good. Tasks it already started stay." : "Stops it for good. Its posts stay in Updates."}
        action="Delete"
        onConfirm={async () => {
          await api.deleteWake(w.id);
          await refresh();
        }}
      />
    </li>
  );
}

export function Watching({ className }: { className?: string }) {
  const wakes = useQuery({ queryKey: ["wakes"], queryFn: api.wakes });
  const qc = useQueryClient();
  const [form, setForm] = useState<{ kind: WakeKind; wake?: WakeSummary } | null>(null);
  const done = () => {
    setForm(null);
    void qc.invalidateQueries({ queryKey: ["wakes"] });
  };

  if (form)
    return (
      <div className={className}>
        <h3 className="text-4 font-semibold">{form.wake ? `Edit ${form.wake.title}` : FORM_TITLE[form.kind]}</h3>
        <p className="mt-0.5 mb-4 text-2 text-ink-3">{FORM_DETAIL[form.kind]}</p>
        <WakeForm kind={form.kind} {...(form.wake ? { wake: form.wake } : {})} onDone={done} />
      </div>
    );

  const list = wakes.data ?? [];
  const on = list.filter((w) => w.enabled);
  const off = list.filter((w) => !w.enabled);
  return (
    <div className={className}>
      <div className="flex flex-wrap gap-2">
        {NEW.map((n) => (
          <Button key={n.kind} onClick={() => setForm({ kind: n.kind })} className="h-8 px-2.5 text-2">
            <Plus size={14} strokeWidth={1.75} aria-hidden /> {n.label}
          </Button>
        ))}
      </div>
      {wakes.error && (
        <p role="alert" className="mt-3 text-2 text-fail">
          {wakes.error.message}
        </p>
      )}
      {wakes.data && !list.length && <Empty title="Nothing watched yet" detail="Watches post what changes, routines repeat, follow-ups run once." />}
      {!!on.length && (
        <ul aria-label="Active" className="mt-3">
          {on.map((w) => (
            <WakeRow key={w.id} w={w} onEdit={() => setForm({ kind: w.kind, wake: w })} />
          ))}
        </ul>
      )}
      {!!off.length && (
        <>
          <h3 className="mt-5 font-mono text-1 text-ink-3">paused</h3>
          <ul aria-label="Paused">
            {off.map((w) => (
              <WakeRow key={w.id} w={w} onEdit={() => setForm({ kind: w.kind, wake: w })} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
