// What the routes, the scheduler and heartbeats share: creating a chat, sending to it, and the folder moves.
import { clearUnattended } from "./unattended.ts";
import { ChatError } from "../errors.ts";
import { posix } from "node:path";
import { tagSource, withAttachments, type ApprovalMode, type Session } from "@cortex/shared";
import { loadConfig, defaultModel } from "../config/load.ts";
import { createSession, getConversationId, getSession, setConversationId, setFallbackTitle } from "../db/sessions.ts";
import { supportsVision } from "../models/discovery.ts";
import { getProject } from "../projects/projects.ts";
import { ConversationBusy, RewindRefused, type ModelRef } from "../runtime/port.ts";
import { getBox, getRuntime } from "../runtime/index.ts";
import { chatDir, ensureChatDir, MoveError, moveChat, moveNote } from "../workspace/layout.ts";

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
}

// What a chat starts with when nothing else is asked for.
// provider and model are null until a provider is set up; the chat page then asks for one before a message is sent.
export type ChatDefaults = Pick<Session, "reasoningEffort" | "mode"> & { provider: string | null; model: string | null };

export async function chatDefaults(): Promise<ChatDefaults> {
  const cfg = await loadConfig();
  const model = defaultModel(cfg);
  return {
    provider: model?.provider ?? null,
    model: model?.name ?? null,
    // "" is config.toml's "explicitly cleared" sentinel, so `||` collapses it to null.
    reasoningEffort: cfg.model?.reasoning_effort || null,
    mode: cfg.approval?.default_mode ?? "strict",
  };
}

export async function createChat(opts: NewChat = {}): Promise<Session> {
  const cfg = await loadConfig();
  const defaults = defaultModel(cfg);
  const provider = opts.provider ?? defaults?.provider;
  const model = opts.model ?? defaults?.name;
  if (!provider || !model) throw new ChatError("No model is set up. Add a provider under Settings → Models.", 409);
  if (opts.projectId && !getProject(opts.projectId)) throw new ChatError("Unknown project", 404);
  const session = createSession({
    provider,
    model,
    // "" is config.toml's "explicitly cleared" sentinel, so `||` collapses it to null.
    reasoningEffort: opts.reasoningEffort !== undefined ? opts.reasoningEffort : cfg.model?.reasoning_effort || null,
    mode: opts.mode ?? cfg.approval?.default_mode ?? "strict",
    projectId: opts.projectId ?? null,
    title: opts.title,
    trigger: opts.trigger,
    jobId: opts.jobId,
  });
  await ensureChatDir(getBox(), session.id);
  const conversationId = await getRuntime().create({ sessionId: session.id, model: modelRefOf(session) });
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

interface PreparedMessage {
  text: string;
  images: { data: string; mimeType: string }[];
  title: string;
  requestId: string;
  whenBusy: "steer" | "queue" | "reject";
}

// Everything that can reject a message except the run store, so a rewind can check it before forgetting anything.
async function prepareMessage(sessionId: string, msg: OutgoingMessage): Promise<PreparedMessage> {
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
  return {
    text: withAttachments(msg.text, paths),
    images,
    title: msg.text.trim() || paths.map((p) => posix.basename(p)).join(", "),
    requestId: msg.requestId,
    whenBusy: msg.whenBusy ?? "steer",
  };
}

async function deliverMessage(sessionId: string, msg: PreparedMessage): Promise<"started" | "queued"> {
  const wasBusy = getSession(sessionId)?.status === "RUNNING";
  setFallbackTitle(sessionId, msg.title);
  clearUnattended(sessionId); // a person is here now
  try {
    await getRuntime().submit(conversationOf(sessionId), { text: msg.text, images: msg.images, requestId: msg.requestId, whenBusy: msg.whenBusy });
  } catch (err) {
    if (err instanceof ConversationBusy) throw new ChatError("The chat is busy.", 409);
    throw err;
  }
  return wasBusy ? "queued" : "started";
}

// Returns whether the message started a run or joined one in progress.
export async function sendMessage(sessionId: string, msg: OutgoingMessage): Promise<"started" | "queued"> {
  return deliverMessage(sessionId, await prepareMessage(sessionId, msg));
}

// Edit (with `text`) or retry (without) one of the user's messages: the chat forgets it and everything after it, then the message is sent again.
export async function rewindChat(sessionId: string, itemId: string, edit: { text?: string; requestId: string }): Promise<void> {
  const session = getSession(sessionId);
  if (!session) throw new ChatError("Unknown chat", 404);
  const runtime = getRuntime();
  const conversation = conversationOf(sessionId);
  const original = (await runtime.view(conversation)).items.find((i) => i.kind === "user" && i.id === itemId);
  if (original?.kind !== "user") throw new ChatError("That message is no longer in the chat.", 404);
  const outgoing = await prepareMessage(sessionId, {
    text: edit.text ?? original.text,
    requestId: edit.requestId,
    attachments: original.attachments?.map((a) => a.relPath),
    whenBusy: "reject",
  });
  try {
    const next = await runtime.rewind(conversation, itemId);
    if (next !== conversation) setConversationId(sessionId, next);
  } catch (err) {
    if (err instanceof ConversationBusy) throw new ChatError("Stop the chat before editing or retrying a message.", 409);
    if (err instanceof RewindRefused) throw new ChatError(err.message, err.status);
    throw err;
  }
  await deliverMessage(sessionId, outgoing);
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
