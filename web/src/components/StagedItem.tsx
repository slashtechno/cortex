// A staged call: recorded while nobody was watching, in a dashed box with Apply and Discard. Once settled it is a plain tool line.
import { useMutation } from "@tanstack/react-query";
import type { ToolItem } from "@cortex/shared";
import { api, ApiError } from "../lib/api.ts";
import { toolSubject } from "../lib/format.ts";
import { MAIL_STAGED, mailTitle } from "../lib/mailCall.ts";
import { Entry } from "./Entry.tsx";
import { ToolArgs, ToolLine } from "./ToolLine.tsx";
import { Button, FormError } from "./Form.tsx";

const TITLE: Record<string, string> = {
  bash: "Staged command",
  write: "Staged file write",
  edit: "Staged file edit",
  remember: "Staged note",
  forget: "Staged forget",
  skill_write: "Staged skill",
  schedule: "Staged schedule",
};

export function StagedItem({ item, onDecide = api.decideStaged }: { item: ToolItem; onDecide?: typeof api.decideStaged }) {
  const decision = useMutation({ mutationFn: (d: "apply" | "discard") => onDecide(item.actionId!, d) });
  const busy = decision.isPending ? decision.variables : null;
  // Another device settled it first; the log will show how.
  const error = decision.error instanceof ApiError && decision.error.status === 409 ? null : decision.error;
  if (item.state !== "staged" || item.decision) return <ToolLine item={item} />;

  const tap = (d: "apply" | "discard") => item.actionId && !busy && decision.mutate(d);

  const buttons = (
    <>
      <Button variant="quiet" onClick={() => tap("discard")} disabled={!!busy}>
        {busy === "discard" ? "Discarding" : "Discard"}
      </Button>
      <Button variant="primary" onClick={() => tap("apply")} disabled={!!busy}>
        {busy === "apply" ? "Applying" : "Apply"}
      </Button>
    </>
  );
  return (
    <Entry label="staged" state="staged">
      <div className="-mx-1 mt-0.5 rounded-2 border border-dashed border-rule-strong px-3 py-3">
        <p className="text-3 font-medium text-ink">
          {TITLE[item.tool] ?? mailTitle(item, MAIL_STAGED) ?? `Staged ${item.tool}`}
          {item.tool !== "bash" && !item.tool.startsWith("mcp__") && <span className="ml-2 font-mono text-2 font-normal break-all text-ink-2">{toolSubject(item)}</span>}
        </p>
        <ToolArgs item={item} />
        {item.gate && <p className="mt-2 text-2 text-ink-3">{item.gate.reason}</p>}
        <FormError error={error} className="mt-2" />
        <div className="mt-3 flex justify-end gap-2">{buttons}</div>
      </div>
    </Entry>
  );
}
