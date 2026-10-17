import { toast } from "sonner";
import type { ApprovalMode, Session } from "@cortex/shared";
import { api, extractError, errorMessage } from "./api.ts";
import { invalidateSessions } from "./sessions.ts";

/** Runs a request and tells the user when it fails. Returns the response, or null after a failure. */
export async function attempt(call: Promise<Response>, failure: string): Promise<Response | null> {
  try {
    const res = await call;
    if (!res.ok) {
      toast.error(await extractError(res, failure));
      return null;
    }
    return res;
  } catch (err) {
    toast.error(`${failure}: ${errorMessage(err)}`);
    return null;
  }
}

export const decideApproval = (sessionId: string, approvalId: string, answer: "approve" | "reject") =>
  attempt(api.sessions[":id"].approvals[":approvalId"].$post({ param: { id: sessionId, approvalId }, json: { answer } }), "Could not send your answer");

export const stopChat = (sessionId: string) => attempt(api.sessions[":id"].stop.$post({ param: { id: sessionId } }), "Could not stop the chat");

export const resumeChat = (sessionId: string) => attempt(api.sessions[":id"].resume.$post({ param: { id: sessionId } }), "Could not resume the chat");

/** Edits (with `text`) or retries one of the user's messages. The chat forgets it and what came after, then sends it again. */
export async function rewindChat(sessionId: string, itemId: string, text?: string): Promise<boolean> {
  const res = await attempt(
    api.sessions[":id"].rewind.$post({ param: { id: sessionId }, json: { itemId, requestId: crypto.randomUUID(), ...(text !== undefined ? { text } : {}) } }),
    text === undefined ? "Could not retry the message" : "Could not edit the message"
  );
  invalidateSessions();
  return res !== null;
}

export const compactChat = (sessionId: string) => attempt(api.sessions[":id"].compact.$post({ param: { id: sessionId } }), "Could not compact the chat");

export async function setChatMode(sessionId: string, mode: ApprovalMode): Promise<Session | null> {
  const res = await attempt(api.sessions[":id"].settings.$patch({ param: { id: sessionId }, json: { mode } }), "Could not change the mode");
  invalidateSessions();
  return res ? ((await res.json()) as Session) : null;
}

export async function setRealBrowser(sessionId: string, enabled: boolean): Promise<boolean> {
  const res = await attempt(api.sessions[":id"]["real-browser"].$patch({ param: { id: sessionId }, json: { enabled } }), "Could not change the browser");
  invalidateSessions();
  return res !== null;
}

export async function setHeartbeat(sessionId: string, enabled: boolean, intervalMinutes: number): Promise<boolean> {
  const res = await attempt(
    api.sessions[":id"].heartbeat.$patch({ param: { id: sessionId }, json: { enabled, intervalMinutes } }),
    "Could not change the heartbeat"
  );
  invalidateSessions();
  return res !== null;
}

export async function renameChat(sessionId: string, title: string): Promise<void> {
  await attempt(api.sessions[":id"].title.$patch({ param: { id: sessionId }, json: { title } }), "Could not rename the chat");
  invalidateSessions();
}

export async function archiveChat(sessionId: string, archived: boolean): Promise<void> {
  const res = await attempt(api.sessions[":id"].archived.$patch({ param: { id: sessionId }, json: { archived } }), "Could not archive the chat");
  invalidateSessions();
  if (res) toast.success(archived ? "Chat archived" : "Chat restored");
}

export async function moveChat(sessionId: string, projectId: string | null): Promise<boolean> {
  const res = await attempt(api.sessions[":id"].project.$put({ param: { id: sessionId }, json: { projectId } }), "Could not move the chat");
  invalidateSessions();
  return res !== null;
}

/** One entry point for every per-chat setting; each goes to the route that owns it. */
export async function applySettings(sessionId: string, patch: Partial<ChatDraft>): Promise<void> {
  const { mode, realBrowserEnabled, ...model } = patch;
  if (mode) await setChatMode(sessionId, mode);
  if (realBrowserEnabled !== undefined) await setRealBrowser(sessionId, realBrowserEnabled);
  if (Object.keys(model).length) {
    await attempt(api.sessions[":id"].settings.$patch({ param: { id: sessionId }, json: model }), "Could not change the model");
    invalidateSessions();
  }
}

/** What a chat that has not been created yet will start with; the header edits it until the first message. */
// provider and model are null until a provider is set up.
export type ChatDraft = Pick<Session, "reasoningEffort" | "mode" | "realBrowserEnabled"> & { provider: string | null; model: string | null };

export async function createChat(body: { projectId?: string | null; draft?: ChatDraft } = {}): Promise<Session | null> {
  const { draft, projectId } = body;
  const json = {
    projectId,
    ...(draft && { provider: draft.provider ?? undefined, model: draft.model ?? undefined, mode: draft.mode, ...(draft.reasoningEffort && { reasoningEffort: draft.reasoningEffort }) }),
  };
  const res = await attempt(api.sessions.$post({ json }), "Could not start a chat");
  const created = res ? ((await res.json()) as Session) : null;
  if (created && draft?.realBrowserEnabled) await setRealBrowser(created.id, true);
  invalidateSessions();
  return created;
}

async function remove(call: Promise<Response>, noun: "chat" | "project"): Promise<boolean> {
  const res = await attempt(call, `Could not delete the ${noun}`);
  invalidateSessions();
  if (res) toast.success(`${noun === "chat" ? "Chat" : "Project"} deleted`);
  return res !== null;
}

export const deleteChat = (sessionId: string) => remove(api.sessions[":id"].$delete({ param: { id: sessionId } }), "chat");

export const deleteProject = (projectId: string) => remove(api.projects[":id"].$delete({ param: { id: projectId } }), "project");

export const deleteArtifact = (sessionId: string, key: string) =>
  attempt(api.sessions[":id"].artifacts[":key"].$delete({ param: { id: sessionId, key } }), "Could not delete the artifact");

export const renameArtifact = (sessionId: string, key: string, title: string) =>
  attempt(api.sessions[":id"].artifacts[":key"].$patch({ param: { id: sessionId, key }, json: { title } }), "Could not rename the artifact");
