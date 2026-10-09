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

export const compactChat = (sessionId: string) => attempt(api.sessions[":id"].compact.$post({ param: { id: sessionId } }), "Could not compact the chat");

export async function setChatMode(sessionId: string, mode: ApprovalMode): Promise<Session | null> {
  const res = await attempt(api.sessions[":id"].settings.$patch({ param: { id: sessionId }, json: { mode } }), "Could not change the mode");
  invalidateSessions();
  return res ? ((await res.json()) as Session) : null;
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

export async function createChat(body: { projectId?: string | null } = {}): Promise<Session | null> {
  const res = await attempt(api.sessions.$post({ json: body }), "Could not start a chat");
  invalidateSessions();
  return res ? ((await res.json()) as Session) : null;
}
