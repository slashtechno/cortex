// The approval slip: the only boxed element in the log. Resolving cross-fades the buttons to the decision, holds, then drains into a plain line.
import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { cn } from "../lib/cn.ts";
import type { GrantLength, ToolItem } from "@cortex/shared";
import { api, ApiError } from "../lib/api.ts";
import { toolSubject } from "../lib/format.ts";
import { askOf, ruleOffer } from "../lib/asks.ts";
import { useFileLinks } from "../lib/panel.ts";
import { isHandover } from "../lib/liveBrowser.ts";
import { Entry } from "./Entry.tsx";
import { RawArgs, ToolArgs } from "./log/ToolArgs.tsx";
import { ToolLine } from "./ToolLine.tsx";
import { Button, buttonClass, FormError } from "./Form.tsx";

type Decided = "approved" | "denied" | "expired";
type Phase = "open" | "resolved" | "draining" | "done";

/** A resolved slip shows its decision this long, then drains away over `DRAIN_MS`. */
const HOLD_MS = 600;
const DRAIN_MS = 200;

const WORD: Record<Decided, string> = { approved: "Approved", denied: "Denied", expired: "Not run" };
const HANDED: Record<Decided, string> = { approved: "Done", denied: "Skipped", expired: "Not run" };

const decide = async (actionId: string, d: "approve" | "deny", length?: GrantLength): Promise<Decided> => {
  try {
    return (await api.decide(actionId, d, length)).state as Decided;
  } catch (e) {
    // Another device settled it first: show what happened instead of an error.
    if (e instanceof ApiError && e.status === 409) return e.data.state === "approved" || e.data.state === "denied" ? e.data.state : "expired";
    throw e;
  }
};

/** A tool call with an action: a slip while it waits (and while it resolves in view), a plain tool line otherwise. `taskId`: outside the task page, where a hand-over links to the task's browser. */
export function ApprovalItem({ item, live, taskId, onDecide = decide }: { item: ToolItem; live?: string; taskId?: string; onDecide?: typeof decide }) {
  const [phase, setPhase] = useState<Phase>(item.state === "waiting" ? "open" : "done");
  const [local, setLocal] = useState<Decided | null>(null);
  const decision = useMutation({ mutationFn: ({ d, length }: { d: "approve" | "deny"; length?: GrantLength }) => onDecide(item.actionId!, d, length), onSuccess: setLocal });
  // Always allow approves once its rule is saved, so the other buttons wait for it.
  const allow = useMutation({
    mutationFn: (pattern: string) => api.addRule({ tool: "bash", pattern, verdict: "allow" }),
    onSuccess: () => item.actionId && decision.mutate({ d: "approve" }),
  });
  const busy = decision.isPending ? decision.variables.d : allow.isPending ? "approve" : null;
  const decided = local ?? (item.state === "waiting" ? null : (item.decision ?? null));
  const tap = (d: "approve" | "deny", length?: GrantLength) => item.actionId && !busy && decision.mutate({ d, length });
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const handover = isHandover(item);
  const links = useFileLinks();
  const ask = askOf(item);
  const grant = !!item.target?.grant;
  const theirs = item.tool === "user_browser";
  const rule = ruleOffer(item);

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

  const resolved = phase !== "open";
  return (
    <Entry label="asks" state={resolved ? "done" : "waiting"}>
      <div className="relative mt-0.5 px-3 py-3">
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
              <p className="mt-1 text-2 text-ink-2">{theirs ? "Do this in your browser, in the tab group named Cortex, then press Done." : "Take control in the browser, then press Done."}</p>
            </>
          ) : grant ? (
            <>
              <p className="text-3 font-medium break-words text-ink">{ask.title}</p>
              <p className="mt-1 font-mono text-2 break-all text-ink-2">{String(item.args.url ?? "")}</p>
              <p className="mt-1 text-2 text-ink-2">The task could then read everything you can see on this site, and follow links and type there without asking. A malicious page could mislead it.</p>
            </>
          ) : (
            <>
              <p className="text-3 font-medium text-ink">
                {ask.title}
                {item.tool !== "bash" && !item.tool.startsWith("mcp__") && <span className="ml-2 font-mono text-2 font-normal break-all text-ink-2">{toolSubject(item)}</span>}
              </p>
              {/* Strict's own reason ("asks before every command") says nothing the mode does not; a rule's or the reviewer's does. */}
              {item.gate && item.gate.by !== "mode" && <p className="mt-0.5 text-2 text-ink-2">{item.gate.reason}</p>}
              <ToolArgs item={item} />
              <RawArgs item={item} />
            </>
          )}
          <FormError error={decision.error ?? allow.error} className="mt-2" />
          <div className="mt-3 grid justify-items-end [&>*]:col-start-1 [&>*]:row-start-1">
            <div className={cn("flex flex-wrap justify-end gap-2 transition-opacity duration-[var(--dur-fast)]", resolved && "pointer-events-none opacity-0")} inert={resolved}>
              {rule && (
                <Button variant="quiet" onClick={() => allow.mutate(rule)} disabled={!!busy} title={`Adds the rule allow bash "${rule}" in Settings, Rules`}>
                  Always allow
                </Button>
              )}
              <Button variant="quiet" onClick={() => tap("deny")} disabled={!!busy}>
                {handover ? "Skip" : "Deny"}
              </Button>
              {grant && (
                <Button onClick={() => tap("approve", "always")} disabled={!!busy} title="Every task in projects that offer this browser">
                  Always
                </Button>
              )}
              {handover &&
                !theirs &&
                (links ? (
                  <Button onClick={links.browser}>Open browser</Button>
                ) : (
                  taskId && (
                    <Link to={`/t/${taskId}?panel=browser`} className={buttonClass()}>
                      Open browser
                    </Link>
                  )
                ))}
              <Button variant="primary" onClick={() => tap("approve")} disabled={!!busy}>
                {handover ? (busy === "approve" ? "Handing back" : "Done") : ask.verb}
              </Button>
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
