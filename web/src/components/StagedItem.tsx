// A staged call: recorded while nobody was watching, in a dashed box with Apply and Discard. Once settled it is a plain tool line.
import { useState } from "react";
import type { ToolItem } from "@cortex/shared";
import { api, ApiError } from "../lib/api.ts";
import { toolSubject } from "../lib/format.ts";
import { MAIL_STAGED, mailTitle } from "../lib/mailCall.ts";
import { Entry } from "./Entry.tsx";
import { ToolArgs, ToolLine } from "./ToolLine.tsx";

const TITLE: Record<string, string> = {
  bash: "Staged command",
  write: "Staged file write",
  edit: "Staged file edit",
  remember: "Staged note",
  forget: "Staged forget",
  skill_write: "Staged skill",
  schedule: "Staged schedule",
};

/** `compact`: one line with the buttons beside it, for a card under a post on Home. */
export function StagedItem({ item, onDecide = api.decideStaged, compact = false }: { item: ToolItem; onDecide?: typeof api.decideStaged; compact?: boolean }) {
  const [busy, setBusy] = useState<"apply" | "discard" | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (item.state !== "staged" || item.decision) return <ToolLine item={item} />;

  async function tap(d: "apply" | "discard") {
    if (!item.actionId || busy) return;
    setBusy(d);
    setError(null);
    try {
      await onDecide(item.actionId, d);
    } catch (e) {
      // Another device settled it first; the log will show how.
      if (!(e instanceof ApiError && e.status === 409)) setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  const buttons = (
    <>
      <button type="button" onClick={() => tap("discard")} disabled={!!busy} className="press h-9 rounded-1 px-3 text-3 text-ink-2 disabled:opacity-50">
        {busy === "discard" ? "Discarding" : "Discard"}
      </button>
      <button type="button" onClick={() => tap("apply")} disabled={!!busy} className="h-9 rounded-1 bg-ink px-4 text-3 font-medium text-paper disabled:opacity-50">
        {busy === "apply" ? "Applying" : "Apply"}
      </button>
    </>
  );
  if (compact)
    return (
      <Entry label="staged" state="staged">
        <div className="-mx-1 mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2 border border-dashed border-rule-strong py-1.5 pr-1.5 pl-3">
          <p className="min-w-0 flex-1 basis-48 truncate font-mono text-2 text-ink-2" title={toolSubject(item)}>
            <span className="text-ink">{item.tool}</span> {toolSubject(item)}
          </p>
          <div className="flex gap-1">{buttons}</div>
          {error && (
            <p role="alert" className="w-full text-2 text-fail">
              {error}
            </p>
          )}
        </div>
      </Entry>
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
        {error && (
          <p role="alert" className="mt-2 text-2 text-fail">
            {error}
          </p>
        )}
        <div className="mt-3 flex justify-end gap-2">{buttons}</div>
      </div>
    </Entry>
  );
}
