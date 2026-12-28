// The verdict for one call. Strict asks before every change.
// Auto goes through user rules, the read-only command list, the connection rule and the reviewer; any failure asks.
import { timedOut, type GateBy, type GateTarget, type InAuto, type Rule, type RuleVerdict, type Verdict } from "@cortex/shared";
import type { Mode } from "../store/index.ts";
import type { ReviewCall, Reviewer } from "../ports/reviewer.ts";
import { readOnlyCommand } from "./parse.ts";
import { allowingRule, describeRule, restrictingRule } from "./rules.ts";

/** What a call is, as its tool describes it; null is a read. What happens to each kind is decided below, nowhere else. */
export type GateInput =
  | null
  | { kind: "shell"; command: string }
  | { kind: "write" }
  /** To another task, which runs on it under its own approvals. */
  | { kind: "message" }
  /** Starting or stopping an app by name, or deleting the task's own. */
  | { kind: "app" }
  /** Saved as a suggestion that does nothing until the user keeps it, or the task's own follow-up. */
  | { kind: "suggest"; target?: GateTarget }
  /** Forgetting a memory, changing a schedule that is not the task's own, or deleting an app another task made. */
  | { kind: "kept"; summary: string; args: Record<string, unknown>; target?: GateTarget }
  /** Only the user can do it, such as a captcha or a sign-in in the browser. */
  | { kind: "user" }
  /** Looking at a page in the user's own browser on a site they allowed; the log keeps where. */
  | { kind: "look"; target: GateTarget }
  /** A site the user does not allow in their own browser yet. */
  | { kind: "site"; target: GateTarget }
  /** A step that may change something on a site. `light`: moving or typing on a site the user allowed. `target`: the site and element, as the page has them. */
  | { kind: "browser"; summary: string; args: Record<string, unknown>; light?: boolean; target?: GateTarget }
  /** `inAuto`: what Auto does unless the user set `policy`. Both are read when the call is gated. */
  | { kind: "connection"; summary: string; args: Record<string, unknown>; readOnly: boolean; inAuto: InAuto; policy: RuleVerdict | null };

export type GateVerdict = { verdict: Verdict; by: GateBy; reason: string };

/** `folders`: the task's working folder, then its apps'. `asked`: the user's latest messages. The reviewer is told both. */
export type GateContext = {
  tool: string;
  mode: Mode;
  attended: boolean;
  rules: Rule[];
  reviewer: () => Reviewer | null;
  signal: AbortSignal;
  /** How long the reviewer may take before the call asks (Settings, Limits). */
  reviewMs: number;
  folders?: string[];
  asked?: string[];
};

const v = (verdict: Verdict, by: GateBy, reason: string): GateVerdict => ({ verdict, by, reason });

const CHANGE_NAMES = {
  shell: "command",
  write: "file change",
  message: "message to another task",
  app: "change to an app",
  browser: "browser step that may change a site",
  connection: "change through a connection",
  kept: "change to a kept memory, schedule or app",
};
const SETTING = "this tool's setting in Settings, Connections";

/** With nobody watching, what would ask is held for later, or refused where later is no use. */
export async function check(input: GateInput, ctx: GateContext): Promise<GateVerdict> {
  const out = await decide(input, ctx);
  if (out.verdict !== "ask" || ctx.attended) return out;
  if (input?.kind === "user") return v("deny", "mode", "Nobody is watching this run, so it cannot wait for the user. Finish without it and say what the user needs to do");
  if (input?.kind === "site")
    return v(
      "deny",
      "mode",
      "The user does not allow this site in their browser yet, and nobody is watching this run. Finish without it and say how to allow it: open the site there, click the Cortex icon and press Share this tab, then Always beside the site",
    );
  return { ...out, verdict: "stage" };
}

/** The first line that applies decides. */
async function decide(input: GateInput, ctx: GateContext): Promise<GateVerdict> {
  if (!input || input.kind === "look") return v("run", "read", "Reads run without asking.");
  if (input.kind === "user") return v("ask", "mode", "Only the user can do this.");

  // The user's Deny and Ask hold in both modes, for a read-only tool too.
  const command = input.kind === "shell" ? input.command : null;
  const policy = input.kind === "connection" ? input.policy : null;
  const rule = restrictingRule(ctx.rules, ctx.tool, command);
  if (rule?.verdict === "deny") return v("deny", "rule", `Denied by the rule ${describeRule(rule)}.`);
  if (policy === "deny") return v("deny", "rule", `Denied by ${SETTING}.`);
  if (rule) return v("ask", "rule", `Asked by the rule ${describeRule(rule)}.`);
  if (policy === "ask") return v("ask", "rule", `Asked by ${SETTING}.`);

  // The same in both modes.
  if (input.kind === "suggest") return v("run", "mode", "A suggestion does nothing until the user keeps it, and a follow-up only continues its task.");
  if (input.kind === "site") return v("ask", "mode", "You have not allowed this site in that browser yet.");
  if (input.kind === "connection" && input.readOnly) return v("run", "connection", "The tool declares that it only reads.");

  if (ctx.mode === "strict") return v("ask", "mode", `Strict asks before every ${CHANGE_NAMES[input.kind]}.`);

  // Auto from here on.
  const allowing = allowingRule(ctx.rules, ctx.tool, command);
  if (allowing) return v("run", "rule", `Allowed by the rule ${describeRule(allowing)}.`);
  if (policy === "allow") return v("run", "rule", `Allowed by ${SETTING}.`);

  switch (input.kind) {
    case "write":
    case "message":
    case "app":
      return v("run", "mode", `Auto does not ask before a ${CHANGE_NAMES[input.kind]}.`);
    case "shell":
      if (readOnlyCommand(input.command)) return v("run", "parser", "A read-only command.");
      return review({ tool: ctx.tool, kind: "shell", summary: input.command, args: {}, ...(ctx.folders ? { folders: ctx.folders } : {}) }, ctx);
    case "browser":
      if (input.light) return v("run", "mode", "Auto moves and types on sites you allowed.");
      return review({ tool: ctx.tool, kind: "browser", summary: input.summary, args: input.args }, ctx);
    case "connection":
      if (input.inAuto === "run") return v("run", "connection", "Auto runs this tool without asking.");
      if (input.inAuto === "ask") return v("ask", "connection", "Auto asks before this tool unless you set it to Allow.");
      return review({ tool: ctx.tool, kind: "connection", summary: input.summary, args: input.args }, ctx);
    case "kept":
      return review({ tool: ctx.tool, kind: "kept", summary: input.summary, args: input.args }, ctx);
  }
}

/** The reviewer's answer. No reviewer, an error or a late answer asks. */
async function review(call: ReviewCall, ctx: GateContext): Promise<GateVerdict> {
  const reviewer = ctx.reviewer();
  if (!reviewer) return v("ask", "reviewer", "Sent for review, but no reviewer is chosen in Settings, Models, so Auto asks.");
  const deadline = AbortSignal.timeout(ctx.reviewMs);
  try {
    const r = await reviewer.review({ ...call, ...(ctx.asked ? { asked: ctx.asked } : {}) }, AbortSignal.any([ctx.signal, deadline]));
    return v(r.caution ? "ask" : "run", "reviewer", `Sent for review. ${r.reason}`);
  } catch (e) {
    if (ctx.signal.aborted) throw e;
    const why = timedOut(deadline) ? "did not answer in time" : `failed (${e instanceof Error ? e.message : e})`;
    return v("ask", "reviewer", `Sent for review. The reviewer ${why}, so Auto asks.`);
  }
}
