// What the routes, the scheduler and heartbeats share: creating a chat, sending to it, and the folder moves.
import { clearUnattended } from "./unattended.ts";
import { posix } from "node:path";
import { tagSource, withAttachments, type ApprovalMode, type Session } from "@cortex/shared";
import { loadConfig, requireDefaultModel } from "../config/load.ts";
import { createSession, getConversationId, getSession, setConversationId, setFallbackTitle } from "../db/sessions.ts";
import { supportsVision } from "../models/discovery.ts";
import { getProject } from "../projects/projects.ts";
import { ConversationBusy, type ModelRef } from "../runtime/port.ts";
import { getBox, getRuntime } from "../runtime/index.ts";
import { chatDir, ensureChatDir, MoveError, moveChat, moveNote } from "../workspace/layout.ts";

export class ChatError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400
  ) {
    super(message);
  }
}

const IMAGE_MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" };

const modelRefOf = (s: Pick<Session, "provider" | "model" | "reasoningEffort">): ModelRef => ({
  provider: s.provider,
  model: s.model,
  reasoningEffort: s.reasoningEffort,
});

interface NewChat {
  provider?: string;
  model?: string;
  reasoningEffort?: string | null;
  mode?: ApprovalMode;
  projectId?: string | null;
  title?: string;
  trigger?: Session["trigger"];
  jobId?: string | null;
  allowedTools?: string[] | null;
}

// What a chat starts with when nothing else is asked for.
export async function chatDefaults(): Promise<Pick<Session, "provider" | "model" | "reasoningEffort" | "mode">> {
  const cfg = await loadConfig();
  const model = requireDefaultModel(cfg);
  return {
    provider: model.provider,
    model: model.name,
    // "" is config.toml's "explicitly cleared" sentinel, so `||` collapses it to null.
    reasoningEffort: cfg.model?.reasoning_effort || null,
    mode: cfg.approval?.default_mode ?? "strict",
  };
}

export async function createChat(opts: NewChat = {}): Promise<Session> {
  const cfg = await loadConfig();
  const defaults = requireDefaultModel(cfg);
  if (opts.projectId && !getProject(opts.projectId)) throw new ChatError("Unknown project", 404);
  const session = createSession({
    provider: opts.provider ?? defaults.provider,
    model: opts.model ?? defaults.name,
    // "" is config.toml's "explicitly cleared" sentinel, so `||` collapses it to null.
    reasoningEffort: opts.reasoningEffort !== undefined ? opts.reasoningEffort : cfg.model?.reasoning_effort || null,
    mode: opts.mode ?? cfg.approval?.default_mode ?? "strict",
    projectId: opts.projectId ?? null,
    title: opts.title,
    trigger: opts.trigger,
    jobId: opts.jobId,
    allowedTools: opts.allowedTools,
  });
  await ensureChatDir(getBox(), session.id);
  const conversationId = await getRuntime().create({ sessionId: session.id, model: modelRefOf(session), allowedTools: opts.allowedTools });
  setConversationId(session.id, conversationId);
  return getSession(session.id)!;
}

export function conversationOf(sessionId: string): string {
  const id = getConversationId(sessionId);
  if (!id) throw new ChatError("Unknown chat", 404);
  return id;
}

interface OutgoingMessage {
  text: string;
  requestId: string;
  // Paths relative to the chat folder of files already uploaded.
  attachments?: string[];
  whenBusy?: "steer" | "queue" | "reject";
}

// Returns whether the message started a run or joined one in progress.
export async function sendMessage(sessionId: string, msg: OutgoingMessage): Promise<"started" | "queued"> {
  const session = getSession(sessionId);
  if (!session) throw new ChatError("Unknown chat", 404);
  const paths = (msg.attachments ?? []).map((p) => posix.normalize(p));
  if (paths.some((p) => p.startsWith("..") || p.startsWith("/"))) throw new ChatError("Attachments must be inside the chat folder");
  if (!msg.text.trim() && paths.length === 0) throw new ChatError("text or an attachment is required");

  // Pictures go to a model that can see them; every file is also named in the text so the agent can open it.
  const images: { data: string; mimeType: string }[] = [];
  if (paths.length && (await supportsVision(session.provider, session.model))) {
    const fs = getBox().fs(chatDir(sessionId));
    for (const p of paths) {
      const mimeType = IMAGE_MIME[posix.extname(p).toLowerCase()];
      if (mimeType) images.push({ data: Buffer.from(await fs.readBinaryFile(p)).toString("base64"), mimeType });
    }
  }
  const text = withAttachments(msg.text, paths);
  setFallbackTitle(sessionId, msg.text.trim() || paths.map((p) => posix.basename(p)).join(", "));

  const wasBusy = session.status === "RUNNING";
  clearUnattended(sessionId); // a person is here now
  try {
    await getRuntime().submit(conversationOf(sessionId), { text, images, requestId: msg.requestId, whenBusy: msg.whenBusy ?? "steer" });
  } catch (err) {
    if (err instanceof ConversationBusy) throw new ChatError("The chat is busy.", 409);
    throw err;
  }
  return wasBusy ? "queued" : "started";
}

// A message the scheduler writes for the chat, shown as a system line.
export function systemMessage(source: "heartbeat" | "scheduled" | "system", text: string): string {
  return tagSource(source, text);
}

export const STOPPED_NOTE = "Stopped by the user.";

// Stops the work and leaves a line in the chat, which the agent also reads on its next turn.
export async function stopChat(sessionId: string): Promise<void> {
  const conversation = conversationOf(sessionId);
  await getRuntime().abort(conversation);
  await getRuntime().note(conversation, STOPPED_NOTE);
}

export async function moveToProject(sessionId: string, projectId: string | null): Promise<Session> {
  try {
    const moved = await moveChat(getBox(), sessionId, projectId);
    if (moved.from !== moved.to) {
      const project = projectId ? getProject(projectId) : null;
      await getRuntime().note(conversationOf(sessionId), moveNote(project?.name ?? null, sessionId));
    }
  } catch (err) {
    if (err instanceof MoveError) throw new ChatError(err.message, err.status);
    throw err;
  }
  return getSession(sessionId)!;
}
