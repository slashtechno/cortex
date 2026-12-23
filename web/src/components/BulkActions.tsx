// Actions on the picked rows of a list: a button that acts at once, and Delete, which confirms first.
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Trash2, type LucideIcon } from "lucide-react";
import type { BulkResult } from "@cortex/shared";
import { count } from "../lib/format.ts";
import type { Selection } from "../lib/selection.ts";
import { Confirm } from "./Confirm.tsx";
import { Button } from "./Form.tsx";
import { useToast } from "./Toaster.tsx";

type Act = { done: string; run: () => Promise<{ count: number; failed?: BulkResult["failed"] }> };

/** What every action on a list ends with: `keys` read again, a toast of how many it changed, and select mode off. */
export function useBulk({ noun, keys, selection }: { noun: string; keys: string[]; selection: Selection }) {
  const qc = useQueryClient();
  const toast = useToast();
  const perform = async ({ done, run }: Act) => {
    const r = await run();
    await Promise.all(keys.map((key) => qc.invalidateQueries({ queryKey: [key] })));
    toast.add({ title: `${done} ${count(r.count, noun)}` });
    for (const f of r.failed ?? []) toast.add({ title: `Could not change ${f.name}`, description: f.error, type: "error" });
    selection.setOn(false);
  };
  const act = useMutation({ mutationFn: perform, onError: toast.failed("Could not change them") });
  return { noun, perform, act };
}
type Bulk = ReturnType<typeof useBulk>;

export function BulkButton({ icon: Icon, label, danger, ...p }: { icon: LucideIcon; label: string; danger?: boolean; disabled?: boolean; className?: string; onClick: () => void }) {
  return (
    <Button variant={danger ? "danger" : "quiet"} size="sm" {...p}>
      <Icon size={14} strokeWidth={1.75} aria-hidden /> {label}
    </Button>
  );
}

/** Acts at once on `ids`, the picked rows it would change; hidden when there are none. */
export function BulkAction({
  bulk,
  ids,
  run,
  done,
  ...look
}: {
  bulk: Bulk;
  ids: string[];
  run: (ids: string[]) => ReturnType<Act["run"]>;
  done: string;
  icon: LucideIcon;
  label: string;
  className?: string;
}) {
  if (!ids.length) return null;
  return <BulkButton {...look} disabled={bulk.act.isPending} onClick={() => bulk.act.mutate({ done, run: () => run(ids) })} />;
}

/** `detail`: what goes and what stays. */
export function BulkDelete({ bulk, picked, run, detail }: { bulk: Bulk; picked: { id: string; name: string }[]; run: (ids: string[]) => ReturnType<Act["run"]>; detail: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <BulkButton icon={Trash2} label="Delete" danger disabled={!picked.length || bulk.act.isPending} onClick={() => setOpen(true)} />
      <Confirm
        open={open}
        onOpenChange={setOpen}
        title={`Delete ${count(picked.length, bulk.noun)}`}
        path={picked.map((p) => p.name).join(", ")}
        detail={detail}
        action="Delete"
        onConfirm={() => bulk.perform({ done: "Deleted", run: () => run(picked.map((p) => p.id)) })}
      />
    </>
  );
}
