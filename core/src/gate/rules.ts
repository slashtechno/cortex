// User rules: allow, ask or deny by tool name and, for bash, a command pattern. * matches anything.
import { globMatches, type Rule } from "@cortex/shared";
import { parseCommand, readsOnly } from "./parse.ts";

const glob = (pattern: string, anchored: boolean) => new RegExp(`${anchored ? "^" : "(?:^|[\\s;&|(])"}${pattern.trim().split("*").map(RegExp.escape).join(".*")}${anchored ? "$" : ""}`, "s");

const forTool = (rules: Rule[], tool: string) => rules.filter((r) => globMatches(r.tool.trim(), tool));

/** The deny, else the ask rule that matches. A command pattern matches anywhere in the command. */
export function restrictingRule(rules: Rule[], tool: string, command: string | null): Rule | null {
  const hits = forTool(rules, tool).filter((r) => r.verdict !== "allow" && (r.pattern === null || (command !== null && glob(r.pattern, false).test(command))));
  return hits.find((r) => r.verdict === "deny") ?? hits[0] ?? null;
}

/**
 * The allow rule that lets this call run. With a command, it must read as plain commands, and each one must match
 * an allow pattern or only read, so `git status; rm -rf ~` is not allowed by a `git status` rule.
 */
export function allowingRule(rules: Rule[], tool: string, command: string | null): Rule | null {
  const allows = forTool(rules, tool).filter((r) => r.verdict === "allow");
  if (command === null) return allows.find((r) => r.pattern === null) ?? null;
  if (allows.some((r) => r.pattern === null)) return allows.find((r) => r.pattern === null)!;
  const parts = parseCommand(command);
  if (!parts) return null;
  let used: Rule | null = null;
  for (const p of parts) {
    const r = allows.find((a) => glob(a.pattern!, true).test(p.text));
    if (r) used ??= r;
    else if (!readsOnly(p)) return null;
  }
  return used;
}

export const describeRule = (r: Rule) => `${r.verdict} ${r.tool}${r.pattern ? ` "${r.pattern}"` : ""}`;
