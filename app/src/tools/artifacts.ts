// render_artifact shows ephemeral content inline as an artifact event with no file behind it.
// render_image shows an image: a local file is read here (it never accepts base64), a remote URL goes through wsrv.nl.
import { z } from "zod";
import { readFile, stat } from "node:fs/promises";
import { extname } from "node:path";
import type { ToolDef } from "../run/toolDef.ts";
import { currentSessionId } from "../run/context.ts";
import { appendEvent } from "../db/events.ts";
import { ArtifactKind } from "@cortex/shared";
import { confineInSessionDir } from "../sessionData/store.ts";
import { resolveInWorkspace } from "../sessionData/workspacePaths.ts";
import { IMAGE_EXT_MIME } from "../attachments/attachments.ts";

const artifactSchema = z.object({
  kind: ArtifactKind,
  content: z.string().min(1),
  title: z.string().optional(),
});

// Exactly one of path (local file) or url (remote image) must be provided.
const renderImageSchema = z
  .object({
    path: z.string().optional(),
    url: z.string().url().optional(),
    title: z.string().optional(),
  })
  .refine((a) => (a.path !== undefined) !== (a.url !== undefined), {
    message: "Provide exactly one of path (local file) or url (remote image).",
  });

const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

// wsrv.nl is a free image proxy: it fetches the source URL server-side, so the browser never contacts
// the origin, and `w` caps the width. The URL in the iframe's <img src> is always a plain image
// request to wsrv.nl, so the model can't smuggle a script URL into the page.
const PROXY_BASE = "https://wsrv.nl/";
const PROXY_WIDTH = 1200;

// svg/bmp are allowed here (not in attachments.ts) because the bytes only land in a sandboxed iframe.
const MIME_BY_EXT: Record<string, string> = { ...IMAGE_EXT_MIME, ".bmp": "image/bmp", ".svg": "image/svg+xml" };

// Looks in the workspace, then the session's files. stat (not readFile) catches an oversized file before reading it.
async function resolveImageFile(sessionId: string, path: string): Promise<{ full: string; size: number }> {
  const resolvers = [() => resolveInWorkspace(sessionId, path), () => confineInSessionDir(sessionId, path)];
  for (const resolve of resolvers) {
    try {
      const full = await resolve();
      const { size } = await stat(full);
      return { full, size };
    } catch {
      // Not under this root (escapes it or is missing); try the next.
    }
  }
  throw new Error(`"${path}" not found in the workspace or this session's files.`);
}

// Emits an <img> as an html artifact event.
function emitImage(sessionId: string, src: string, title: string): void {
  const html = `<img src="${src}" style="max-width:100%;height:auto;display:block;margin:0 auto" />`;
  appendEvent(sessionId, { type: "artifact", kind: "html", content: html, title });
}

export const artifactTools: ToolDef[] = [
  {
    name: "render_artifact",
    description:
      "Show a diagram or an HTML/SVG/markdown preview inline in the chat — not saved as a file (for that, use " +
      "session_files_write with display:true instead). To show an existing image file, use render_image " +
      "instead of hand-building an <img> tag here. Args: kind ('html' | 'svg' | 'markdown' | 'mermaid'), " +
      "content (string), title (string, optional).",
    inputSchema: artifactSchema,
    trust: "sandboxed",
    execute: async (args: unknown) => {
      const { kind, content, title } = artifactSchema.parse(args);
      appendEvent(currentSessionId(), { type: "artifact", kind, content, title });
      return { status: "rendered", kind };
    },
  },
  {
    name: "render_image",
    description:
      "Show an image inline in the chat. Pass `path` for a local file (checks the code execution sandbox/workspace " +
      "first, then THIS session's own files — reads the bytes itself, don't base64-encode it yourself, max 3MB), or " +
      "`url` for a remote image (proxied through wsrv.nl, http(s) only). Provide exactly one. " +
      "Args: path (string) OR url (string), title (string, optional).",
    inputSchema: renderImageSchema,
    trust: "sandboxed",
    execute: async (args: unknown) => {
      const { path, url, title } = renderImageSchema.parse(args);
      const sessionId = currentSessionId();
      if (url !== undefined) {
        const parsed = new URL(url);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          throw new Error("Only http(s) image URLs are supported.");
        }
        // encodeURIComponent escapes `"`, so the URL can't break out of the src attribute.
        emitImage(sessionId, `${PROXY_BASE}?url=${encodeURIComponent(url)}&w=${PROXY_WIDTH}`, title ?? url);
        return { status: "rendered", url };
      }
      const imagePath = path!; // the schema guarantees exactly one of path and url
      const { full, size } = await resolveImageFile(sessionId, imagePath);
      if (size > MAX_IMAGE_BYTES) {
        throw new Error(`"${imagePath}" is ${(size / 1_000_000).toFixed(1)}MB, over the 3MB render_image limit.`);
      }
      const mime = MIME_BY_EXT[extname(imagePath).toLowerCase()] ?? "application/octet-stream";
      const bytes = await readFile(full);
      emitImage(sessionId, `data:${mime};base64,${bytes.toString("base64")}`, title ?? imagePath);
      return { status: "rendered", path: imagePath };
    },
  },
];
