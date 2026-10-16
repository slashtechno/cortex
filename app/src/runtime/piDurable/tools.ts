// Converts Cortex's runtime-independent ToolSpec to a Pi Durable tool, and runs the approval policy around it.
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { Type } from "@earendil-works/pi-ai";
import { defineTool, type ToolExecutionApi, type ToolExecutionResult, type ToolRegistration } from "@earendil-works/pi-durable";
import type { Context } from "@earendil-works/chord";
import type { ChatView } from "@cortex/shared";
import type { RuntimeDeps } from "../port.ts";
import type { ToolResult, ToolSpec } from "../toolSpec.ts";
import { ApprovalsDoc, ChatDoc } from "./state.ts";
import { APPROVAL_REQUEST, type ApprovalRequestData } from "./view.ts";

// A granted approval covers one retry of that exact call, and only for a while.
const APPROVAL_TTL_MS = 60 * 60 * 1000;

function callHash(tool: string, args: unknown): string {
  const canonical = JSON.stringify(args, (_k, v) =>
    v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v
  );
  return createHash("sha256").update(`${tool}\n${canonical}`).digest("hex").slice(0, 32);
}

function jsonSchemaOf(spec: ToolSpec) {
  const { $schema: _drop, ...schema } = z.toJSONSchema(spec.schema) as Record<string, unknown>;
  return Type.Unsafe(schema);
}

const blocked = (text: string, approvalId?: string): ToolExecutionResult => ({
  output: [{ type: "text", text }],
  isError: true,
  details: { cortex: { blocked: true, ...(approvalId ? { approvalId } : {}) } },
});

// Returns a result when the call must not run now, or null when it may.
async function gate(spec: ToolSpec, args: unknown, api: ToolExecutionApi, context: Context, deps: RuntimeDeps, sessionId: string): Promise<ToolExecutionResult | null> {
  const info = await spec.gate?.(args as never, { sessionId });
  if (!info) return null;
  const hash = callHash(spec.name, args);

  const granted = await api.commit(async (tx) => {
    const doc = await tx.doc(ApprovalsDoc, api.conversationId);
    const i = doc.approved.findIndex((a) => a.hash === hash && Date.now() - a.at < APPROVAL_TTL_MS);
    if (i < 0) return false;
    doc.approved.splice(i, 1);
    return true;
  }, context);
  if (granted) return null;

  const verdict = await deps.policy.check({ sessionId, tool: spec.name, ...info, args }, context.abortSignal);
  if (verdict.run) return null;

  if (!deps.host.attended(sessionId)) {
    return blocked("Denied: this run is unattended and this call needs the user's approval. Find another way. If there is none, call report_blocked.");
  }

  const approvalId = await api.commit(async (tx) => {
    const doc = await tx.doc(ApprovalsDoc, api.conversationId);
    const existing = doc.pending.find((p) => p.hash === hash);
    if (existing) return existing.approvalId;
    const id = randomUUID();
    doc.pending.push({ approvalId: id, hash, tool: spec.name });
    const data: ApprovalRequestData = { approvalId: id, tool: spec.name, args, reason: verdict.reason, ...(info.secrets?.length ? { secrets: info.secrets } : {}) };
    await tx.appendEntry(api.conversationId, { kind: APPROVAL_REQUEST, data: JSON.parse(JSON.stringify(data)) });
    return id;
  }, context);
  return blocked("This call needs the user's approval and was not run. Stop and wait: their answer arrives as your next message.", approvalId);
}

function toResult(r: ToolResult): ToolExecutionResult {
  return {
    ...(r.text !== undefined ? { output: [{ type: "text" as const, text: r.text }] } : {}),
    ...(r.isError ? { isError: true } : {}),
    ...(r.details ? { details: { cortex: r.details } as never } : {}),
    ...(r.terminate ? { control: { terminate: true as const } } : {}),
  };
}

// A readable list of what is wrong, plus the tool's own hint: a raw schema dump leaves a small model guessing.
export function invalidArguments(spec: ToolSpec, error: z.ZodError): string {
  return `Invalid arguments:\n${z.prettifyError(error)}${spec.invalidHint ? `\n${spec.invalidHint}` : ""}`;
}

export function toPiTool(spec: ToolSpec, deps: RuntimeDeps, viewOf: (conversationId: string) => Promise<ChatView>): ToolRegistration {
  return defineTool({
    name: spec.name,
    description: spec.description,
    parameters: jsonSchemaOf(spec),
    replay: spec.replay ?? "unsafe",
    ...(spec.keep ? { outputLimits: { retain: spec.keep } } : {}),
    execute: async (args, api, context) => {
      const sessionId = (await api.snapshot(ChatDoc, api.conversationId, context))?.sessionId;
      if (!sessionId) throw new Error("this conversation has no chat");
      const parsed = spec.schema.safeParse(args);
      if (!parsed.success) throw new Error(invalidArguments(spec, parsed.error));

      const stopped = await gate(spec, parsed.data, api, context, deps, sessionId);
      if (stopped) return stopped;

      const result = await spec.run(parsed.data, {
        sessionId,
        callId: api.callId,
        signal: context.abortSignal ?? new AbortController().signal,
        cwd: await deps.host.cwd(sessionId),
        profile: await deps.host.profile(sessionId),
        box: deps.box,
        secrets: deps.secrets,
        output: (chunk) => api.output(chunk),
        artifacts: async () =>
          (await viewOf(String(api.conversationId))).items.flatMap((i) => (i.kind === "artifact" && !i.supersededBy ? [{ id: i.key, kind: i.artifact, title: i.title }] : [])),
      });
      return toResult(result);
    },
  }) as ToolRegistration;
}
