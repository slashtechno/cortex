// Exact/symbolic math for the agent, so it doesn't do arithmetic and algebra by hand.
// Pure computation with no I/O or side effects, so it's trust: "sandboxed" (safe/always-on).
import { z } from "zod";
import { ComputeEngine } from "@cortex-js/compute-engine";
import type { ToolDef } from "../run/toolDef.ts";

// One shared engine: parse/evaluate/solve are all synchronous, so calls never
// interleave mid-computation even under concurrent tool calls.
const ce = new ComputeEngine();

const schema = z.object({
  expression: z
    .string()
    .describe(
      'A math expression in LaTeX, e.g. "\\frac{1}{3}+\\frac{1}{6}", "2^{100}", ' +
        '"\\frac{d}{dx}x^3+2x", or "x^2-4=0" for solve.'
    ),
  op: z
    .enum(["evaluate", "simplify", "solve"])
    .default("evaluate")
    .describe('"evaluate" for exact/numeric results, "simplify" to reduce algebraically, "solve" to solve for `variable`.'),
  variable: z.string().optional().describe('Variable to solve for. Required when op is "solve".'),
});

export const mathTools: ToolDef[] = [
  {
    name: "math_eval",
    description:
      "Exact and numeric math computation via a symbolic compute engine — arithmetic, algebra, calculus. " +
      "Use this instead of computing by hand for anything beyond trivial arithmetic. " +
      'Args: expression (LaTeX string), op ("evaluate" | "simplify" | "solve", default "evaluate"), variable (for solve).',
    inputSchema: schema,
    trust: "sandboxed",
    execute: async (args: unknown) => {
      const { expression, op, variable } = schema.parse(args);
      const expr = ce.parse(expression);
      if (!expr.isValid) {
        return { error: expr.errors.map((e) => e.toString()).join("; ") || "could not parse expression" };
      }
      if (op === "solve") {
        if (!variable) return { error: 'variable is required when op is "solve"' };
        // ce.parse()'s declared return type doesn't narrow to the full BoxedExpression
        // interface, which is where solve() is declared — narrow locally for this call.
        // Must stay a method call (not destructured) so `this` still binds to expr.
        const solutions = (expr as unknown as { solve(v: string): ReadonlyArray<{ toString(): string }> | null }).solve(
          variable
        );
        if (!solutions) return { error: `could not solve for ${variable}` };
        return { solutions: solutions.map((s) => s.toString()) };
      }
      const result = op === "simplify" ? expr.simplify() : expr.evaluate();
      return { result: result.toString(), numeric: result.N().toString() };
    },
  },
];
