// The verdict for one call. Strict asks before every command, file change, connection write and message to another task.
// Auto goes through user rules, the read-only command list, the connection rule and the reviewer; any failure asks.
import { timedOut, type GateBy, type GateTarget, type Rule, type Verdict } from "@cortex/shared";
import type { Mode } from "../store/index.ts";
import type { Reviewer } from "../ports/reviewer.ts";
import { readOnlyCommand } from "./parse.ts";
import { allowingRule, describeRule, restrictingRule } from "./rules.ts";

export type GateInput =
  | { kind: "shell"; command: string; secrets: string[] }
  | { kind: "write"; summary: string }
  /** Forgetting a note, changing or deleting a schedule that is not the task's own: asks in both modes; allow rules and the reviewer never let it run. */
  | { kind: "always"; summary: string }
  /** A note, skill or schedule saved as a suggestion that does nothing until the user keeps it, or a task's own follow-up: runs unless a rule denies or asks. */
  | { kind: "suggest"; summary: string }
  /** A message to another task, which runs on it under its own gate: Strict asks, Auto sends. */
  | { kind: "message"; summary: string }
  /** Starting, stopping or deleting an app by name, any task's: Strict asks, Auto runs. Files stay, so it can be started again. */
  | { kind: "app"; summary: string }
  /** Something only the user can do, such as a captcha or a sign-in in the browser: asks while they are there, refused when nobody is. */
  | { kind: "user"; summary: string }
  /** A browser step that may change something on a site: a click, typed text, a key press, a script or a file moved. Opening and reading pages need no decision. `light`: moving or typing on a site the user allowed, which Auto runs without review. `target`: the site and element, as the page has them. */
  | { kind: "browser"; action: string; summary: string; args: Record<string, unknown>; light?: boolean; target?: GateTarget }
  /** Looking at a page in the user's own browser on a site they allowed: runs like a call with no gate, and the log keeps where. */
  | { kind: "look"; target: GateTarget }
  /** A site the user does not allow in their own browser yet: asks in both modes, and refused when nobody is there. */
  | { kind: "site"; summary: string; target: GateTarget }
  /** A connection tool with its annotations and the user's per-tool policy, read when the call is gated. `always`: asks like `always` once denials are weighed. */
  | {
      kind: "connection";
      service: string;
      tool: string;
      readOnly: boolean;
      destructive: boolean;
      openWorld: boolean;
      policy: "allow" | "ask" | "deny" | null;
      always?: boolean;
      /** Stays in the user's own account, so Auto runs it. */
      own?: boolean;
      args: Record<string, unknown>;
    }
  | null;

export type GateVerdict = { verdict: Verdict; by: GateBy; reason: string };

/** `folder` is the task's working folder and `asked` the user's latest messages, which the reviewer is told. */
export type GateContext = {
  tool: string;
  mode: Mode;
  attended: boolean;
  rules: Rule[];
  reviewer: () => Reviewer | null;
  signal: AbortSignal;
  /** How long the reviewer may take before the call asks (Settings, Limits). */
  reviewMs: number;
  folder?: string;
  asked?: string[];
};

const v = (verdict: Verdict, by: GateBy, reason: string): GateVerdict => ({ verdict, by, reason });

/** Unattended runs stage what would ask, so nothing waits on a person who is not there. */
export async function check(input: GateInput, ctx: GateContext): Promise<GateVerdict> {
  if (input?.kind === "user")
    return ctx.attended
      ? v("ask", "mode", "Only the user can do this.")
      : v("deny", "mode", "Nobody is watching this run, so it cannot wait for the user. Finish without it and say what the user needs to do");
  const out = await decide(input, ctx);
  if (input?.kind === "site" && out.verdict === "ask" && !ctx.attended)
    return v(
      "deny",
      "mode",
      "The user does not allow this site in their browser yet, and nobody is watching this run. Finish without it and say how to allow it: open the site there, click the Cortex icon and press Share this tab, then Always beside the site",
    );
  return out.verdict === "ask" && !ctx.attended ? { ...out, verdict: "stage" } : out;
}

async function decide(input: Exclude<GateInput, { kind: "user" }>, ctx: GateContext): Promise<GateVerdict> {
  if (!input || input.kind === "look") return v("run", "read", "Reads run without asking.");
  const command = input.kind === "shell" ? input.command : null;

  // Denials only tighten, so they hold in both modes.
  const restricting = restrictingRule(ctx.rules, ctx.tool, command);
  if (restricting?.verdict === "deny") return v("deny", "rule", `Denied by the rule ${describeRule(restricting)}.`);
  if (input.kind === "connection" && input.policy === "deny") return v("deny", "rule", `Denied by this tool's setting in Settings, Connections.`);
  if (input.kind === "suggest")
    return restricting
      ? v("ask", "rule", `Asked by the rule ${describeRule(restricting)}.`)
      : v("run", "mode", "A suggestion does nothing until the user keeps it, and a follow-up only continues its task.");
  if (input.kind === "always" || (input.kind === "connection" && input.always)) return v("ask", "mode", "Forgetting a note, changing a schedule the task did not set and sending mail always ask.");

  if (input.kind === "site") return v("ask", "mode", "You have not allowed this site in that browser yet.");

  if (ctx.mode === "strict") {
    if (input.kind === "connection" && input.readOnly) return v("run", "connection", "Reads through a connection run without asking.");
    const what =
      input.kind === "shell"
        ? "command"
        : input.kind === "write"
          ? "file change"
          : input.kind === "browser"
            ? "browser step that may change a site"
            : input.kind === "message"
              ? "message to another task"
              : input.kind === "app"
                ? "change to an app"
                : "change through a connection";
    return v("ask", "mode", `Strict asks before every ${what}.`);
  }

  if (restricting) return v("ask", "rule", `Asked by the rule ${describeRule(restricting)}.`);
  if (input.kind === "connection" && input.policy === "ask") return v("ask", "rule", "Asked by this tool's setting in Settings, Connections.");
  const allowing = allowingRule(ctx.rules, ctx.tool, command);
  if (allowing) return v("run", "rule", `Allowed by the rule ${describeRule(allowing)}.`);
  if (input.kind === "connection" && input.policy === "allow") return v("run", "rule", "Allowed by this tool's setting in Settings, Connections.");

  if (input.kind === "write") return v("run", "mode", "Auto runs file changes in the task's folder.");
  if (input.kind === "message") return v("run", "mode", "Auto sends messages to other tasks.");
  if (input.kind === "app") return v("run", "mode", "Auto starts, stops and deletes apps.");
  if (input.kind === "browser" && input.light) return v("run", "mode", "Auto moves and types on sites you allowed.");
  if (input.kind === "shell" && !input.secrets.length && readOnlyCommand(input.command)) return v("run", "parser", "A read-only command.");
  if (input.kind === "connection") {
    if (input.readOnly) return v("run", "connection", "The tool declares that it only reads.");
    if (input.own) return v("run", "connection", "It stays in the user's own mail account.");
    // MCP's defaults: a tool that is not read-only may destroy data and reach outside its service unless it says otherwise.
    if (input.destructive || input.openWorld) return v("ask", "connection", "Its server does not mark this tool as safe to run without asking.");
  }

  const reviewer = ctx.reviewer();
  if (!reviewer) return v("ask", "reviewer", "Sent for review, but no reviewer is chosen in Settings, Models, so Auto asks.");
  const base =
    input.kind === "shell"
      ? { tool: ctx.tool, kind: "shell" as const, summary: input.command, args: {}, secrets: input.secrets, ...(ctx.folder ? { folder: ctx.folder } : {}) }
      : input.kind === "browser"
        ? { tool: ctx.tool, kind: "browser" as const, summary: input.summary, args: input.args, secrets: [] }
        : { tool: ctx.tool, kind: "connection" as const, summary: `${input.service}: ${input.tool}`, args: input.args, secrets: [] };
  const call = ctx.asked ? { ...base, asked: ctx.asked } : base;
  const deadline = AbortSignal.timeout(ctx.reviewMs);
  try {
    const r = await reviewer.review(call, AbortSignal.any([ctx.signal, deadline]));
    return v(r.caution ? "ask" : "run", "reviewer", `Sent for review. ${r.reason}`);
  } catch (e) {
    if (ctx.signal.aborted) throw e;
    return v(
      "ask",
      "reviewer",
      timedOut(deadline) ? "Sent for review. The reviewer did not answer in time, so Auto asks." : `Sent for review. The reviewer failed (${e instanceof Error ? e.message : e}), so Auto asks.`,
    );
  }
}
