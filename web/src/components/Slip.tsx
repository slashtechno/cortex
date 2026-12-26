// The approval slip: the only boxed element in the log. Resolving cross-fades the buttons to the decision, holds, then drains into a plain line.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { cn } from "../lib/cn.ts";
import { connectionTool, type ToolItem } from "@cortex/shared";
import { api, ApiError } from "../lib/api.ts";
import { toolSubject } from "../lib/format.ts";
import { askOf, ruleOffer, toolOffer } from "../lib/asks.ts";
import type { MessageNames } from "../lib/messages.ts";
import { useConnections } from "../lib/ownership.ts";
import { useFileLinks } from "../lib/panel.ts";
import { isHandover } from "../lib/liveBrowser.ts";
import { Entry } from "./Entry.tsx";
import { AllowTool } from "./connections/AllowTool.tsx";
import { RawArgs, ToolArgs } from "./log/ToolArgs.tsx";
import { useToast } from "./Toaster.tsx";
import { ToolLine } from "./ToolLine.tsx";
import { Button, buttonClass, FormError } from "./Form.tsx";

type Decided = "approved" | "denied" | "expired";
type Phase = "open" | "draining" | "done";

/** A resolved slip shows its decision this long, then drains away over `DRAIN_MS`. */
const HOLD_MS = 600;
const DRAIN_MS = 200;

const WORD: Record<Decided, string> = { approved: "Approved", denied: "Denied", expired: "Not run" };
const HANDED: Record<Decided, string> = { approved: "Done", denied: "Skipped", expired: "Not run" };

const decide = async (actionId: string, d: "approve" | "deny"): Promise<Decided> => {
  try {
    return (await api.decide(actionId, d)).state as Decided;
  } catch (e) {
    // Another device settled it first: show what happened instead of an error.
    if (e instanceof ApiError && e.status === 409) return e.data.state === "approved" || e.data.state === "denied" ? e.data.state : "expired";
    throw e;
  }
};

/** A tool call with an action: a slip while it waits (and while it resolves in view), a plain tool line otherwise. `taskId`: outside the task page, where a hand-over links to the task's browser. */
export function ApprovalItem({ item, live, names, taskId, onDecide = decide }: { item: ToolItem; live?: string; names?: MessageNames; taskId?: string; onDecide?: typeof decide }) {
  const [phase, setPhase] = useState<Phase>(item.state === "waiting" ? "open" : "done");
  const decision = useMutation({ mutationFn: (d: "approve" | "deny") => onDecide(item.actionId!, d) });
  const rule = ruleOffer(item);
  const qc = useQueryClient();
  const toast = useToast();
  // Always allow approves once it is saved, so the other buttons wait for it.
  const allow = useMutation({
    mutationFn: async () => {
      if (rule) {
        await api.addRule({ tool: "bash", pattern: rule, verdict: "allow" });
        toast.add({ title: "Rule saved", description: "Change it in Settings, Permissions." });
        return;
      }
      // Two tools can share the name the model calls, so only a single match is certain to be this one.
      const [match, other] = (await api.connections()).flatMap((c) => c.tools.filter((t) => t.toolName === item.tool).map((tool) => ({ c, tool })));
      if (!match || other) throw new Error("Cannot tell which tool this is. Set it in Settings, Connections.");
      const { c, tool } = match;
      await api.setToolPolicy(c.id, tool.name, "allow");
      void qc.invalidateQueries({ queryKey: ["connections"] });
      toast.add({ title: `${tool.name} set to Allow`, description: `Change it in Settings, Connections, under ${c.name}.` });
    },
    onSuccess: () => item.actionId && decision.mutate("approve"),
  });
  // A tool that asks by default takes a second look before it never asks again; an exact command or one the reviewer held does not.
  const [confirming, setConfirming] = useState(false);
  const connections = useConnections().data;
  const risky = !rule && item.gate?.by === "connection" ? connectionTool(item.tool, connections) : null;
  const busy = decision.isPending ? decision.variables : allow.isPending ? "approve" : null;
  const decided = decision.data ?? (item.state === "waiting" ? null : (item.decision ?? null));
  const tap = (d: "approve" | "deny") => item.actionId && !busy && decision.mutate(d);
  const resolved = decided !== null;
  const handover = isHandover(item);
  const links = useFileLinks();
  const ask = askOf(item, connections);
  const grant = !!item.target?.grant;
  const theirs = item.tool === "user_browser";

  // A decision seen live, from this device or another, plays the resolve; one already made at load does not.
  useEffect(() => {
    if (phase !== "open" || !resolved) return;
    const t = setTimeout(() => setPhase("draining"), HOLD_MS);
    return () => clearTimeout(t);
  }, [phase, resolved]);
  // The plain line replaces the slip only once the log has the decision, so it never reads "Waiting for you" again.
  useEffect(() => {
    if (phase !== "draining" || item.state === "waiting") return;
    const t = setTimeout(() => setPhase("done"), DRAIN_MS);
    return () => clearTimeout(t);
  }, [phase, item.state]);

  if (phase === "done") return <ToolLine item={item} live={live} />;

  return (
    <Entry label="asks" state={resolved ? "done" : "waiting"}>
      <div data-call={item.callId} className="relative mt-0.5 px-3 py-3">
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
              <p className="mt-1 text-2 text-ink">In that browser, press Allow in the Cortex extension. If it is not open, click its icon.</p>
              <p className="mt-1 text-2 text-ink-2">
                Tasks set to that browser could then read all you can see on this site, and follow links and type there without asking. A malicious page could mislead them.
              </p>
            </>
          ) : (
            <>
              <p className="text-3 font-medium text-ink">
                {ask.title}
                {item.tool !== "bash" && !item.tool.startsWith("mcp__") && <span className="ml-2 font-mono text-2 font-normal break-all text-ink-2">{toolSubject(item)}</span>}
              </p>
              {/* Strict's own reason ("asks before every command") says nothing the mode does not; a rule's or the reviewer's does. */}
              {item.gate && item.gate.by !== "mode" && <p className="mt-0.5 text-2 text-ink-2">{item.gate.reason}</p>}
              <ToolArgs item={item} names={names} />
              <RawArgs item={item} />
            </>
          )}
          <FormError error={decision.error ?? allow.error} className="mt-2" />
          {risky && <AllowTool tool={`${risky.name}: ${risky.tool}`} action="Allow and run" open={confirming} onOpenChange={setConfirming} onConfirm={() => allow.mutateAsync()} />}
          <div className="mt-3 grid justify-items-end [&>*]:col-start-1 [&>*]:row-start-1">
            <div className={cn("flex flex-wrap justify-end gap-2 transition-opacity duration-[var(--dur-fast)]", resolved && "pointer-events-none opacity-0")} inert={resolved}>
              {(rule || toolOffer(item)) && (
                <Button
                  variant="quiet"
                  onClick={() => (risky ? setConfirming(true) : allow.mutate())}
                  disabled={!!busy}
                  title={rule ? `Adds the rule allow bash "${rule}" in Settings, Permissions` : "Sets this tool to Allow in Settings, Connections"}
                >
                  Always allow
                </Button>
              )}
              <Button variant="quiet" onClick={() => tap("deny")} disabled={!!busy}>
                {handover ? "Skip" : "Deny"}
              </Button>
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
              {!grant && (
                <Button variant="primary" onClick={() => tap("approve")} disabled={!!busy}>
                  {handover ? (busy === "approve" ? "Handing back" : "Done") : ask.verb}
                </Button>
              )}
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
