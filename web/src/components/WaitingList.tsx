// The calls a run left for the user, as one checklist at the end of the task: the ticked ones are approved and the rest denied.
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { ToolItem } from "@cortex/shared";
import { api } from "../lib/api.ts";
import type { MessageNames } from "../lib/messages.ts";
import { useConnections } from "../lib/ownership.ts";
import { waitingLine } from "../lib/waiting.ts";
import { Entry } from "./Entry.tsx";
import { RawArgs, ToolArgs } from "./log/ToolArgs.tsx";
import { Chevron, Disclosure } from "./Fold.tsx";
import { Button, Checkbox, FormError } from "./Form.tsx";

type Decide = typeof api.decideAll;

/** A row opens on its details unless its line says everything the call does, so a recipient is never approved unseen. */
function Row({ item, names, ticked, onTick, disabled }: { item: ToolItem; names: MessageNames; ticked: boolean; onTick: () => void; disabled: boolean }) {
  const line = waitingLine(item, names, useConnections().data);
  const [open, setOpen] = useState(!line.whole);
  const id = `waiting-${item.callId}`;
  return (
    <li className="border-t border-rule py-1.5 first:border-t-0">
      <div className="flex items-start gap-2">
        <Checkbox checked={ticked} onChange={onTick} disabled={disabled} label={`${line.action}: ${line.subject}`} className="mt-0.5" />
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="press -my-0.5 flex min-w-0 flex-1 items-start gap-1.5 rounded-1 py-0.5 text-left">
          <span className="min-w-0 flex-1">
            <span className="text-3 text-ink">{line.action}</span> <span className="text-2 break-words text-ink-2">{line.subject}</span>
          </span>
          <Chevron open={open} className="mt-1 text-ink-3" />
        </button>
      </div>
      <Disclosure open={open} id={id}>
        <div className="pl-6">
          {item.gate && item.gate.by !== "mode" && <p className="mt-1 text-2 text-ink-2">{item.gate.reason}</p>}
          <ToolArgs item={item} names={names} />
          <RawArgs item={item} />
        </div>
      </Disclosure>
    </li>
  );
}

/** `items`: the task's calls still waiting, oldest first; `names`: message ids to what the user knows them by. */
export function WaitingList({ items, names, onDecide = api.decideAll }: { items: ToolItem[]; names: MessageNames; onDecide?: Decide }) {
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  const ids = items.map((t) => t.actionId!);
  const approve = ids.filter((id) => !unticked.has(id));
  const deny = ids.filter((id) => unticked.has(id));
  // The server answers at once and settles the calls one by one, so the list stays busy until every decided row has left.
  const decision = useMutation({ mutationFn: onDecide });
  const sent = decision.isError ? [] : [...(decision.variables?.approve ?? []), ...(decision.variables?.deny ?? [])];
  const busy = decision.isPending || ids.some((id) => sent.includes(id));
  const approving = busy && !!decision.variables?.approve;
  const tick = (id: string) => setUnticked((s) => (s.delete(id) ? new Set(s) : new Set(s).add(id)));
  return (
    <Entry label="asks" state="waiting">
      <section aria-label="Waiting for you" className="mt-0.5 rounded-2 border border-signal bg-signal-wash px-3 py-3">
        <p className="text-3 font-medium text-ink">{items.length === 1 ? "Waiting for you" : `${items.length} waiting for you`}</p>
        <ul className="mt-1">
          {items.map((t) => (
            <Row key={t.callId} item={t} names={names} ticked={!unticked.has(t.actionId!)} onTick={() => tick(t.actionId!)} disabled={busy} />
          ))}
        </ul>
        <p className="mt-2 text-2 text-ink-3">A new message in this task drops {items.length === 1 ? "it" : "these"}.</p>
        <FormError error={decision.error} className="mt-2" />
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <Button variant="quiet" disabled={busy} onClick={() => decision.mutate({ deny: ids })}>
            {busy && !approving ? "Denying" : items.length === 1 ? "Deny" : "Deny all"}
          </Button>
          <Button variant="primary" disabled={busy || !approve.length} onClick={() => decision.mutate({ approve, ...(deny.length ? { deny } : {}) })}>
            {approving ? "Approving" : items.length === 1 ? "Approve" : deny.length ? `Approve ${approve.length}, deny ${deny.length}` : `Approve ${approve.length}`}
          </Button>
        </div>
      </section>
    </Entry>
  );
}
