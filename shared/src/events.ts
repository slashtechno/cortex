// Small enums shared by app and web. Dependency-free (zod only).

import { z } from "zod";

// IDLE: a new chat with no messages is neither running nor finished.
export const SessionStatus = z.enum(["IDLE", "RUNNING", "WAITING_FOR_CONFIRMATION", "FINISHED", "ERROR"]);
export type SessionStatus = z.infer<typeof SessionStatus>;

export const RunTrigger = z.enum(["chat", "scheduled", "heartbeat"]);
export type RunTrigger = z.infer<typeof RunTrigger>;

export const AttachmentKind = z.enum(["image", "pdf", "text", "other"]);
export type AttachmentKind = z.infer<typeof AttachmentKind>;

// An attached file as the chat view shows it. relPath is relative to the chat folder.
export const AttachmentMeta = z.object({
  filename: z.string(),
  relPath: z.string(),
  kind: AttachmentKind,
  size: z.number(),
});
export type AttachmentMeta = z.infer<typeof AttachmentMeta>;

export const ArtifactKind = z.enum(["mermaid", "html", "svg", "markdown"]);
export type ArtifactKind = z.infer<typeof ArtifactKind>;
