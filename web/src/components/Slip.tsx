// The approval slip: the only boxed element in the log. Resolving cross-fades the buttons to the decision, holds, then drains into a plain line.
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { cn } from "../lib/cn.ts";
import type { ToolItem } from "@cortex/shared";
import { api, ApiError } from "../lib/api.ts";
import { toolSubject } from "../lib/format.ts";
import { MAIL_ASK, mailTitle } from "../lib/mailCall.ts";
import { useFileLinks } from "../lib/panel.ts";
import { isHandover } from "../lib/liveBrowser.ts";
import { Entry } from "./Entry.tsx";
import { ToolArgs, ToolLine } from "./ToolLine.tsx";

type Decided = "approved" | "denied" | "expired";
type Phase = "open" | "resolved" | "draining" | "done";

/** A resolved slip shows its decision this long, then drains away over `DRAIN_MS`. */
export const HOLD_MS = 600;
export const DRAIN_MS = 200;

const TITLE: Record<string, string> = {
  bash: "Run this command",
  write: "Write this file",
  edit: "Edit this file",
  remember: "Remember this",
  forget: "Forget this note",
  skill_write: "Save this skill",
  schedule: "Schedule this",
};
const WORD: Record<Decided, string> = { approved: "Approved", denied: "Denied", expired: "Not run" };
const HANDED: Record<Decided, string> = { approved: "Done", denied: "Skipped", expired: "Not run" };

const decide = async (actionId: string, d: "approve" | "deny"): Promise<Decided> => {
  try {
    return (await api.decide(actionId, d)).state as Decided;
  } catch (e) {
    // Another device settled it first: show what happened instead of an error.
    if (e instanceof ApiError && e.status === 409) return (e.message.match(/approved|denied|expired/)?.[0] ?? "expired") as Decided;
    throw e;
  }
};

/** A tool call with an action: a slip while it waits (and while it resolves in view), a plain tool line otherwise. */
/** `taskId`: outside the task page, where a hand-over links to the task's browser. */
export function ApprovalItem({ item, live, taskId, onDecide = decide }: { item: ToolItem; live?: string; taskId?: string; onDecide?: typeof decide }) {
  const [phase, setPhase] = useState<Phase>(item.state === "waiting" ? "open" : "done");
  const [local, setLocal] = useState<Decided | null>(null);
  const [busy, setBusy] = useState<"approve" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const decided = local ?? (item.state === "waiting" ? null : (item.decision ?? null));
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const handover = isHandover(item);
  const links = useFileLinks();

  // A decision seen live, from this device or another, plays the resolve; one already made at load does not.
  useEffect(() => {
    if (phase !== "open" || !decided) return;
    setPhase("resolved");
    timers.current.push(setTimeout(() => setPhase("draining"), HOLD_MS));
  }, [decided, phase]);
  // The plain line replaces the slip only once the log has the decision, so it never reads "Waiting for you" again.
  useEffect(() => {
    if (phase !== "draining" || item.state === "waiting") return;
    const t = setTimeout(() => setPhase("done"), DRAIN_MS);
    return () => clearTimeout(t);
  }, [phase, item.state]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  if (phase === "done") return <ToolLine item={item} live={live} />;

  async function tap(d: "approve" | "deny") {
    if (!item.actionId || busy) return;
    setBusy(d);
    setError(null);
    try {
      setLocal(await onDecide(item.actionId, d));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  const resolved = phase !== "open";
  return (
    <Entry label="asks" state={resolved ? "done" : "waiting"}>
      <div className="relative -mx-1 mt-0.5 px-3 py-3">
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-0 rounded-2 border border-signal bg-signal-wash transition-opacity duration-[var(--dur-base)] ease-[var(--ease-out)]",
            phase === "draining" && "opacity-0",
          )}
        />
        <div className="relative">
          {handover ? (
            <>
              <p className="text-3 font-medium text-ink">{String(item.args.reason ?? "Take over the browser")}</p>
              <p className="mt-1 text-2 text-ink-2">Take control in the browser, then press Done.</p>
            </>
          ) : (
            <>
              <p className="text-3 font-medium text-ink">
                {TITLE[item.tool] ?? mailTitle(item, MAIL_ASK) ?? `Use ${item.tool}`}
                {item.tool !== "bash" && !item.tool.startsWith("mcp__") && <span className="ml-2 font-mono text-2 font-normal break-all text-ink-2">{toolSubject(item)}</span>}
              </p>
              <ToolArgs item={item} />
              {item.gate && <p className="mt-2 text-2 text-ink-2">{item.gate.reason}</p>}
            </>
          )}
          {error && (
            <p role="alert" className="mt-2 text-2 text-fail">
              {error}
            </p>
          )}
          <div className="mt-3 grid justify-items-end [&>*]:col-start-1 [&>*]:row-start-1">
            <div className={cn("flex gap-2 transition-opacity duration-[var(--dur-fast)]", resolved && "pointer-events-none opacity-0")} inert={resolved}>
              <button type="button" onClick={() => tap("deny")} disabled={!!busy} className="press h-9 rounded-1 px-3 text-3 text-ink-2 disabled:opacity-50">
                {handover ? "Skip" : "Deny"}
              </button>
              {handover &&
                (links ? (
                  <button type="button" onClick={links.browser} className="press h-9 rounded-1 border border-rule-strong px-3 text-3 text-ink">
                    Open browser
                  </button>
                ) : (
                  taskId && (
                    <Link to={`/t/${taskId}?panel=browser`} className="press inline-flex h-9 items-center rounded-1 border border-rule-strong px-3 text-3 text-ink">
                      Open browser
                    </Link>
                  )
                ))}
              <button
                type="button"
                onClick={() => tap("approve")}
                disabled={!!busy}
                className="h-9 rounded-1 bg-ink px-4 text-3 font-medium text-paper transition-opacity duration-[var(--dur-instant)] disabled:opacity-50"
              >
                {handover ? (busy === "approve" ? "Handing back" : "Done") : busy === "approve" ? "Approving" : "Approve"}
              </button>
            </div>
            <p
              role="status"
              className={cn(
                "flex h-9 items-center font-mono text-2 transition-opacity duration-[var(--dur-fast)]",
                resolved ? "opacity-100" : "opacity-0",
                decided === "approved" ? "text-ok" : "text-ink-2",
              )}
            >
              {decided ? (handover ? HANDED : WORD)[decided] : ""}
            </p>
          </div>
        </div>
      </div>
    </Entry>
  );
}
