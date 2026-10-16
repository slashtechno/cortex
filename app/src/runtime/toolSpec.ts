// Tools are declared once, runtime-independent. Each adapter converts them to its own tool format.
import type { z } from "zod";
import type { Box } from "../box/port.ts";
import type { Secrets } from "../secrets/types.ts";
import type { PolicyCall } from "../policy/types.ts";
import type { ModelProfile } from "@cortex/shared";

export interface ToolResult {
  // Omitted: the output streamed through ctx.output becomes the result.
  text?: string;
  isError?: boolean;
  // Ends the run without another model request (report_blocked).
  terminate?: boolean;
  // Structured data for the UI; never shown to the model.
  details?: Record<string, unknown>;
}

export interface ToolContext {
  sessionId: string;
  callId: string;
  signal: AbortSignal;
  // The chat's folder in the box.
  cwd: string;
  box: Box;
  secrets: Secrets;
  // Limits for the model running this chat (see shared/profiles.ts).
  profile: ModelProfile;
  // Streams running output into the chat view.
  output(chunk: string): void;
  // The chat's artifacts as the user sees them: the current version of each, deleted ones gone.
  artifacts(): Promise<{ id: string; kind: string; title?: string }[]>;
}

type Gate = Omit<PolicyCall, "sessionId" | "tool">;

export interface ToolSpec<S extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  description: string;
  schema: S;
  // The JSON Schema the model is shown, for a tool whose arguments `schema` only passes through (MCP tools). Default: derived from `schema`.
  parameters?: Record<string, unknown>;
  // Not offered to the model until it finds the tool with tool_search.
  deferred?: true;
  // What a deferred tool belongs to, named in tool_search so the model knows there is something to search for.
  group?: string;
  // "safe": a call interrupted by a restart may run again. Default: the model is told it was interrupted.
  replay?: "safe" | "unsafe";
  // How much streamed output the result keeps. Default: the last 2000 lines or 50 KB.
  keep?: "head" | "tail";
  // What the approval policy sees for this call, or null when the call never needs a check.
  gate?(args: z.infer<S>, call: { sessionId: string }): Gate | null | Promise<Gate | null>;
  run(args: z.infer<S>, ctx: ToolContext): Promise<ToolResult>;
}
