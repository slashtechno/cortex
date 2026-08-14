// Chat message attachments — upload, classify, and inline into the triggering user message.
//
// Uploads land in the session's app-only data dir, under uploads/ — NOT the workspace volume
// shared with exec. A human-uploaded file shouldn't be silently exec-reachable just because
// it was attached; the agent must explicitly session_files_export it to compute on it.
//
// Pending attachments (uploaded, not yet sent) live in an in-memory map, not on disk — same
// durability as an unsent draft in any chat app; losing them on restart is an acceptable trade.
import { mkdir, readFile, writeFile, unlink } from "node:fs/promises";
import { dirname, extname, basename } from "node:path";
import { randomUUID } from "node:crypto";
import type { AttachmentKind, AttachmentMeta } from "@cortex/shared";
import { extractPdfText } from "./pdf.ts";
import { resolveInSessionDir } from "../sessionData/store.ts";

const UPLOADS_DIR = "uploads";

export const IMAGE_EXT_MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
};
const TEXT_EXTS = new Set([
  ".txt", ".md", ".csv", ".json", ".yaml", ".yml", ".toml", ".xml",
  ".py", ".js", ".ts", ".jsx", ".tsx", ".html", ".css", ".sh", ".log",
]);

const MAX_INLINE_CHARS = 8000;
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25MB — generous for images/PDFs/text, not unbounded

export function classify(filename: string): AttachmentKind {
  const ext = extname(filename).toLowerCase();
  if (ext in IMAGE_EXT_MIME) return "image";
  if (ext === ".pdf") return "pdf";
  if (TEXT_EXTS.has(ext)) return "text";
  return "other";
}

// For serving a file's bytes back. text/pdf/other always get an inert type regardless of
// extension — the browser must never sniff an uploaded file's bytes and render it as HTML,
// or an uploaded .html "text file" becomes stored XSS the moment its raw URL is opened.
export function mimeTypeFor(filename: string, kind: AttachmentKind): string {
  if (kind === "image") {
    return IMAGE_EXT_MIME[extname(filename).toLowerCase()] ?? "application/octet-stream";
  }
  if (kind === "pdf") return "application/pdf";
  if (kind === "text") return "text/plain; charset=utf-8";
  return "application/octet-stream";
}

// filename is attacker-controlled — strip any path components then whitelist characters.
export function safeFilename(filename: string): string {
  const name = basename(filename).replace(/[^A-Za-z0-9._-]/g, "_") || "file";
  return name.slice(0, 200);
}

export interface PendingAttachment extends AttachmentMeta {
  id: string;
}

// sessionId -> pending attachments, in upload order.
const pending = new Map<string, PendingAttachment[]>();

export async function saveUpload(
  sessionId: string,
  filename: string,
  data: Uint8Array
): Promise<PendingAttachment> {
  if (data.byteLength > MAX_UPLOAD_BYTES) {
    throw new Error(`File too large (max ${MAX_UPLOAD_BYTES / 1024 / 1024}MB)`);
  }
  const safe = safeFilename(filename);
  const id = randomUUID().slice(0, 8);
  // Relative to this session's own data dir — the directory itself scopes this to sessionId.
  const relPath = `${UPLOADS_DIR}/${id}_${safe}`;
  const absPath = resolveInSessionDir(sessionId, relPath);

  await mkdir(dirname(absPath), { recursive: true });
  await writeFile(absPath, data);

  const meta: PendingAttachment = { id, filename: safe, relPath, kind: classify(safe), size: data.byteLength };
  const list = pending.get(sessionId) ?? [];
  list.push(meta);
  pending.set(sessionId, list);
  return meta;
}

export function listPending(sessionId: string): PendingAttachment[] {
  return pending.get(sessionId) ?? [];
}

// Drops a not-yet-sent attachment and deletes its file — no reason to leave
// an orphan on disk for something explicitly un-attached before sending.
export async function removePending(sessionId: string, attachmentId: string): Promise<void> {
  const list = pending.get(sessionId) ?? [];
  const match = list.find((m) => m.id === attachmentId);
  if (!match) return;
  pending.set(sessionId, list.filter((m) => m.id !== attachmentId));
  await unlink(resolveInSessionDir(sessionId, match.relPath)).catch(() => {});
}

// Takes and clears the pending list — called once per send so an attachment
// is only ever sent with the message it was attached to.
export function popPending(sessionId: string): PendingAttachment[] {
  const list = pending.get(sessionId) ?? [];
  pending.delete(sessionId);
  return list;
}

export type MessageContent =
  | string
  | Array<
      | { type: "text"; text: string }
      | { type: "image"; image: string; mediaType: string }
    >;

// A plain string when there's no attachment, or a content-parts array otherwise. Runs the
// same way in every mode tier since this is content the human attached, not an agent tool call.
export async function buildMessageContent(
  sessionId: string,
  text: string,
  attachments: AttachmentMeta[],
  vision: boolean
): Promise<MessageContent> {
  if (attachments.length === 0) return text;

  const blocks: Extract<MessageContent, unknown[]> = [];
  if (text) blocks.push({ type: "text", text });

  for (const a of attachments) {
    const absPath = resolveInSessionDir(sessionId, a.relPath);
    if (a.kind === "image") {
      if (vision) {
        const mediaType = IMAGE_EXT_MIME[extname(a.filename).toLowerCase()] ?? "application/octet-stream";
        try {
          const bytes = await readFile(absPath);
          blocks.push({ type: "image", image: bytes.toString("base64"), mediaType });
        } catch {
          blocks.push({ type: "text", text: `[Attached image '${a.filename}' could not be read — it may have been removed from the workspace.]` });
        }
      } else {
        // Defense in depth — the composer already disables image attach for
        // non-vision models, but a paste/drag-drop can bypass a client-side
        // check, and the model may have changed since this was sent.
        blocks.push({
          type: "text",
          text: `[Attached image '${a.filename}' could not be shown — the current model doesn't support vision. It's saved in the session's files at ${a.relPath} if you need to process it as a file instead.]`,
        });
      }
    } else if (a.kind === "pdf") {
      const extracted = await extractPdfText(sessionId, a.relPath).catch(
        (err) => `[Could not extract text from PDF: ${(err as Error).message.slice(0, 200)}]`
      );
      blocks.push({ type: "text", text: `[Contents of ${a.filename}]\n${extracted.slice(0, MAX_INLINE_CHARS)}` });
    } else if (a.kind === "text") {
      try {
        const content = await readFile(absPath, "utf-8");
        blocks.push({ type: "text", text: `[Contents of ${a.filename}]\n${content.slice(0, MAX_INLINE_CHARS)}` });
      } catch {
        blocks.push({ type: "text", text: `[Attached file '${a.filename}' could not be read — it may have been removed from the workspace.]` });
      }
    } else {
      blocks.push({
        type: "text",
        text: `[Attached file '${a.filename}' saved to the session's files at ${a.relPath} — no preview available for this file type.]`,
      });
    }
  }

  return blocks;
}
