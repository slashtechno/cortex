import { useState } from "react";
import { API_URL, api, extractError } from "../../lib/api.ts";
import type { AttachmentMeta } from "@cortex/shared";

export type PendingAttachment = AttachmentMeta & { id: string };

/** Files attached to the message being composed; the server keeps its own pending list until send. */
export function useAttachments(sessionId: string | null, ensureSessionId: () => Promise<string>) {
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [error, setError] = useState("");

  async function attachOne(id: string, file: File) {
    try {
      const form = new FormData();
      form.append("file", file);
      // The upload route reads the multipart body without a validator, so the typed client has no form input for it.
      const res = await fetch(`${API_URL}/api/sessions/${id}/upload`, { method: "POST", credentials: "include", body: form });
      if (res.ok) {
        const meta = (await res.json()) as PendingAttachment;
        setAttachments((prev) => [...prev, meta]);
      } else setError(await extractError(res, "failed to attach file"));
    } catch {
      setError("failed to attach file — check your connection");
    }
  }

  /** The session is resolved once for the batch: a later call would still see the pre-creation `sessionId` and make another. */
  async function attach(files: File[]) {
    setError("");
    try {
      const id = await ensureSessionId();
      for (const file of files) await attachOne(id, file);
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed to attach file");
    }
  }

  async function remove(id: string) {
    if (!sessionId) return;
    const removed = attachments.find((a) => a.id === id);
    setAttachments((prev) => prev.filter((a) => a.id !== id));
    try {
      const res = await api.sessions[":id"].upload[":attachmentId"].$delete({ param: { id: sessionId, attachmentId: id } });
      if (res.ok) return;
      setError(await extractError(res, "failed to remove attachment"));
    } catch {
      setError("failed to remove attachment — check your connection");
    }
    if (removed) setAttachments((prev) => [...prev, removed]);
  }

  return { attachments, error, setError, attach, remove, setAttachments };
}
