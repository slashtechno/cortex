// What a built-in tool declares: its schema, what the gate should see, whether a rerun after a crash is harmless, and how it runs.
import { z } from "zod";
import type { ChildStatus, JobStatus, Owner, ToolDef } from "@cortex/shared";
import type { Box } from "../ports/box.ts";
import type { Task } from "../store/index.ts";
import type { Jobs } from "../jobs/index.ts";

export type ToolContext = {
  box: Box;
  task: Task;
  /** The task's folder (a child's parent's), relative to the box root. */
  cwd: string;
  owner: Owner;
  callId: string;
  executionId: string;
  signal: AbortSignal;
  onOutput: (text: string) => void;
  jobs: Jobs;
  /** Starts a child task with these instructions. */
  spawnChild: (o: { title: string; prompt: string }) => Task;
};

export type ToolResult = { ok: boolean; output: string; filesChanged?: string[]; job?: JobStatus; jobs?: JobStatus[]; child?: ChildStatus };

/** What the gate weighs; null means the call never needs a decision. */
export type GateInfo = { kind: "shell" | "write"; summary: string } | null;

export interface ToolSpec<S extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  schema: S;
  /** "safe": a call cut off by a crash may simply run again. Otherwise it is reported as possibly run. */
  replay?: "safe";
  /** Offered only to these task kinds; every kind when absent. */
  kinds?: Task["kind"][];
  gate(args: z.infer<S>): GateInfo;
  run(args: z.infer<S>, ctx: ToolContext): Promise<ToolResult>;
}

export const defineTool = <S extends z.ZodType>(spec: ToolSpec<S>): ToolSpec => spec as unknown as ToolSpec;

/** The definition the model sees: the input side of the schema, so a field with a default is optional. */
export function toToolDef(spec: ToolSpec): ToolDef {
  const { $schema: _drop, ...parameters } = z.toJSONSchema(spec.schema, { io: "input" }) as Record<string, unknown>;
  return { name: spec.name, description: spec.description, parameters };
}
