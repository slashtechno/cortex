// Chat attachments: upload, classify, and inline into the user message.
//
// Uploads go to the session's app-only data dir, not the workspace shared with exec, so the agent
// must session_files_export a file before computing on it. Pending (not yet sent) attachments
// live in memory and are lost on restart, like an unsent draft.
import { mkdir, readFile, writeFile, unlink } from "node:fs/promises";
import { dirname, extname, basename } from "node:path";
import { randomUUID } from "node:crypto";
import type { AttachmentKind, AttachmentMeta } from "@cortex/shared";
import { extractPdfText } from "./pdf.ts";
import { confineInSessionDir, pdfTextPath, sessionDir } from "../sessionData/store.ts";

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

// Content type for serving a file back. Non-images always get an inert type so an uploaded .html
// is never rendered (stored XSS).
export function mimeTypeFor(filename: string, kind: AttachmentKind): string {
  if (kind === "image") {
    return IMAGE_EXT_MIME[extname(filename).toLowerCase()] ?? "application/octet-stream";
  }
  if (kind === "pdf") return "application/pdf";
  if (kind === "text") return "text/plain; charset=utf-8";
  return "application/octet-stream";
}

// The filename is attacker-controlled: drop path components, then whitelist characters.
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
  const relPath = `${UPLOADS_DIR}/${id}_${safe}`;
  // The confinement check needs the session dir to exist.
  await mkdir(sessionDir(sessionId), { recursive: true });
  const absPath = await confineInSessionDir(sessionId, relPath);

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

// Drops a not-yet-sent attachment and deletes its file.
export async function removePending(sessionId: string, attachmentId: string): Promise<void> {
  const list = pending.get(sessionId) ?? [];
  const match = list.find((m) => m.id === attachmentId);
  if (!match) return;
  pending.set(sessionId, list.filter((m) => m.id !== attachmentId));
  await unlink(await confineInSessionDir(sessionId, match.relPath)).catch(() => {});
}

// Takes and clears the pending list, so an attachment is sent only with its own message.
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

// What the model sees of a text file or a PDF's extracted text: the first MAX_INLINE_CHARS, with a
// notice naming where the rest is when it is cut.
function inlinePreview(filename: string, text: string, fullPath: string): string {
  if (!text.trim()) return `[Contents of ${filename}: no text could be extracted. A scanned PDF has none.]`;
  if (text.length <= MAX_INLINE_CHARS) return `[Contents of ${filename}]\n${text}`;
  return (
    `[Contents of ${filename}: first ${MAX_INLINE_CHARS} of ${text.length} characters]\n${text.slice(0, MAX_INLINE_CHARS)}\n` +
    `[Truncated. The full text is at ${fullPath} in the session's files; session_files_export copies it into the ` +
    `sandbox so workspace_exec and workspace_read can read it in parts.]`
  );
}

// A PDF's text is extracted once and kept next to the upload, so later turns read it instead of
// starting a sandbox to run pdftotext again.
async function readPdfText(sessionId: string, relPath: string): Promise<string> {
  const sidecar = await confineInSessionDir(sessionId, pdfTextPath(relPath));
  try {
    return await readFile(sidecar, "utf-8");
  } catch {
    // Not extracted yet.
  }
  const text = await extractPdfText(sessionId, relPath);
  await writeFile(sidecar, text).catch(() => {});
  return text;
}

// A plain string without attachments, a content-parts array otherwise.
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
    if (a.kind === "image") {
      if (vision) {
        const mediaType = mimeTypeFor(a.filename, "image");
        try {
          const bytes = await readFile(await confineInSessionDir(sessionId, a.relPath));
          blocks.push({ type: "image", image: bytes.toString("base64"), mediaType });
        } catch {
          blocks.push({ type: "text", text: `[Attached image '${a.filename}' could not be read — it may have been removed from the workspace.]` });
        }
      } else {
        // The model may have changed since the image was attached.
        blocks.push({
          type: "text",
          text: `[Attached image '${a.filename}' could not be shown — the current model doesn't support vision. It's saved in the session's files at ${a.relPath} if you need to process it as a file instead.]`,
        });
      }
    } else if (a.kind === "pdf") {
      try {
        const extracted = await readPdfText(sessionId, a.relPath);
        blocks.push({ type: "text", text: inlinePreview(a.filename, extracted, pdfTextPath(a.relPath)) });
      } catch (err) {
        blocks.push({ type: "text", text: `[Could not extract text from PDF: ${(err as Error).message.slice(0, 200)}]` });
      }
    } else if (a.kind === "text") {
      try {
        const content = await readFile(await confineInSessionDir(sessionId, a.relPath), "utf-8");
        blocks.push({ type: "text", text: inlinePreview(a.filename, content, a.relPath) });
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
