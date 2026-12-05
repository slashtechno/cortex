// What a built-in tool declares: its schema, what the gate should see, whether a rerun after a crash is harmless, and how it runs.
import { z } from "zod";
import type { Owner, ToolDef } from "@cortex/shared";
import type { Box } from "../ports/box.ts";

export type ToolContext = {
  box: Box;
  /** The task's folder, relative to the box root. */
  cwd: string;
  owner: Owner;
  callId: string;
  executionId: string;
  signal: AbortSignal;
  onOutput: (text: string) => void;
};

export type ToolResult = { ok: boolean; output: string; filesChanged?: string[] };

/** What the gate weighs; null means the call never needs a decision. */
export type GateInfo = { kind: "shell" | "write"; summary: string } | null;

export interface ToolSpec<S extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  schema: S;
  /** "safe": a call cut off by a crash may simply run again. Otherwise it is reported as possibly run. */
  replay?: "safe";
  gate(args: z.infer<S>): GateInfo;
  run(args: z.infer<S>, ctx: ToolContext): Promise<ToolResult>;
}

export const defineTool = <S extends z.ZodType>(spec: ToolSpec<S>): ToolSpec => spec as unknown as ToolSpec;

/** The definition the model sees: the input side of the schema, so a field with a default is optional. */
export function toToolDef(spec: ToolSpec): ToolDef {
  const { $schema: _drop, ...parameters } = z.toJSONSchema(spec.schema, { io: "input" }) as Record<string, unknown>;
  return { name: spec.name, description: spec.description, parameters };
}
