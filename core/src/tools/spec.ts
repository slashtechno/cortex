// What a built-in tool declares: its schema, what the gate should see, whether a rerun after a crash is harmless, and how it runs.
import { z } from "zod";
import type { ChildStatus, JobStatus, Owner, ToolDef } from "@cortex/shared";
import type { Box, GivenFile } from "../ports/box.ts";
import type { Task } from "../store/index.ts";
import type { Jobs } from "../jobs/index.ts";
import type { Web } from "../ports/web.ts";
import type { Browser } from "../ports/browser.ts";
import type { GateInput } from "../gate/index.ts";
import type { Memories } from "../memories/index.ts";
import type { Schedules } from "../schedules/index.ts";
import type { SkillSuggestions } from "../skills/index.ts";
import type { BrowserLive } from "../browser/live.ts";
import type { Search } from "../search/index.ts";

/** A parent's order to one of its children: its next instructions, or stop. */
export type ChildOrder = { task: string; prompt: string } | { task: string; stop: true };
/** What the order did. */
export type ContinuedChild = { ok: true; task: Task } | { ok: false; output: string };

/** The live browser view, memories, schedules, skills, task search and messages to other tasks, for the tools that use them. */
export type ToolServices = {
  browser: Pick<BrowserLive, "whenFree" | "stale" | "fresh" | "handBack" | "refresh">;
  memories: Memories;
  schedules: Pick<Schedules, "list" | "get" | "create" | "update" | "setEnabled" | "runNow" | "remove" | "check" | "missed" | "clock">;
  skills: Pick<SkillSuggestions, "suggest">;
  search: Search;
  /** Sends text to another task as a notice from `from`; the output says whether it went. */
  tasks: { message: (from: Task, toId: string, text: string, callId: string) => { ok: boolean; output: string } };
};

export type ToolContext = {
  box: Box;
  task: Task;
  /** The task's folder (a child's parent's), relative to the box root. */
  cwd: string;
  owner: Owner;
  callId: string;
  executionId: string;
  /** Characters this call's result may take before the loop cuts it. */
  resultChars: number;
  /** Bytes one file moved in or out of the task's folder may take (`uploadMb`). */
  fileBytes: number;
  signal: AbortSignal;
  onOutput: (text: string) => void;
  jobs: Jobs;
  /** Starts a child task with these instructions. */
  spawnChild: (o: { title: string; prompt: string }) => Task;
  /** Sends one of this task's children its next instructions, or stops it. */
  steerChild: (o: ChildOrder) => ContinuedChild;
  web: Web;
  browser: Browser;
  services: ToolServices;
};

/** `image`: an image the model is shown after the result, relative to the task's folder. `files`: saved in the task's folder by the loop, which names them in the output. `items`: what a schedule reads in place of splitting the output; never logged. */
export type ToolResult = {
  ok: boolean;
  output: string;
  filesChanged?: string[];
  job?: JobStatus;
  jobs?: JobStatus[];
  child?: ChildStatus;
  image?: string;
  files?: GivenFile[];
  items?: { id: string; text: string }[];
};

/** What a tool may look at to say what its call is. */
export type GateAt = {
  task: Pick<Task, "id">;
  browser: Browser;
  /** Whether the task made it, by the task that did: the one test of "its own" for every tool. */
  own?: (maker: string | null) => boolean;
  memory?: Memories["get"];
  schedule?: Schedules["get"];
  app?: Jobs["appByName"];
};

export interface ToolSpec<S extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  schema: S;
  /** "safe": a call cut off by a crash may simply run again. Otherwise it is reported as possibly run. */
  replay?: "safe";
  /** Offered only to these task kinds; every kind when absent. */
  kinds?: Task["kind"][];
  /** The JSON Schema the model sees, when it comes from elsewhere (a connection) rather than `schema`. */
  parameters?: Record<string, unknown>;
  gate(args: z.infer<S>, at: GateAt): GateInput;
  /** Why the call cannot run, found before the gate asks, so the user is never asked to approve a call that would be refused. */
  check?(args: z.infer<S>, ctx: Pick<ToolContext, "task" | "services">): string | null;
  run(args: z.infer<S>, ctx: ToolContext): Promise<ToolResult>;
}

export const defineTool = <S extends z.ZodType>(spec: ToolSpec<S>): ToolSpec => spec as unknown as ToolSpec;

/** The definition the model sees: the input side of the schema, so a field with a default is optional. */
export function toToolDef(spec: ToolSpec): ToolDef {
  if (spec.parameters) return { name: spec.name, description: spec.description, parameters: spec.parameters };
  const { $schema: _drop, ...parameters } = z.toJSONSchema(spec.schema, { io: "input" }) as Record<string, unknown>;
  return { name: spec.name, description: spec.description, parameters };
}
