// The verdict for one call. Strict: anything that runs a command or writes asks; everything else runs.
import type { GateBy, Verdict } from "@cortex/shared";
import type { Mode } from "../store/index.ts";

export type GateInput = { kind: "shell" | "write"; summary: string } | null;
export type GateVerdict = { verdict: Verdict; by: GateBy; reason: string };

// Auto mode arrives with the reviewer; until then it decides exactly like Strict.
export function check(input: GateInput, ctx: { mode: Mode; attended: boolean }): GateVerdict {
  if (!input) return { verdict: "run", by: "mode", reason: "Reads run without asking." };
  const what = input.kind === "shell" ? "command" : "file change";
  if (!ctx.attended) return { verdict: "deny", by: "mode", reason: `Nobody is watching this run, and Strict asks before every ${what}.` };
  return { verdict: "ask", by: "mode", reason: `Strict asks before every ${what}.` };
}
