// render_artifact is the ephemeral counterpart to session_files_write's display:true:
// content that doesn't need a durable file rides the session's event log as its own event type.
// render_image shows an image inline. For a local file it reads the bytes itself (so the model
// can't pass off a hand-drawn <img> as a real photo — it only accepts a path, never base64);
// for a remote URL it emits an <img> proxied through wsrv.nl. Both emit the same artifact event.
import { z } from "zod";
import { readFile, stat } from "node:fs/promises";
import { extname } from "node:path";
import type { ToolDef } from "../run/loop.ts";
import { currentSessionId } from "../run/context.ts";
import { appendEvent } from "../db/events.ts";
import { ArtifactKind } from "@cortex/shared";
import { resolveInSessionDir } from "../sessionData/store.ts";
import { resolveInWorkspace } from "./workspace.ts";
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

// wsrv.nl (images.weserv.nl) is a free image proxy/CDN: it fetches the source
// URL server-side and serves the bytes back, so the browser never contacts the
// origin directly (no hotlink/CORS/CSP issues, and the user's IP isn't sent to
// the source host). `w` caps the width so a huge source image isn't shipped
// whole into a chat card. The proxied URL is what lands in the sandboxed
// iframe's <img src>, so the model can't smuggle a non-image or a script URL
// into the page — it's always a plain image request to wsrv.nl.
const PROXY_BASE = "https://wsrv.nl/";
const PROXY_WIDTH = 1200;

// svg/bmp are added here (absent from attachments.ts's map) because that XSS risk doesn't
// apply: render_image's bytes only ever land inside render_artifact's sandboxed iframe.
const MIME_BY_EXT: Record<string, string> = { ...IMAGE_EXT_MIME, ".bmp": "image/bmp", ".svg": "image/svg+xml" };

// Tries workspace then session files so the model doesn't have to guess which root a path
// is in. stat (not readFile) so an oversized file is caught before its bytes are read.
async function resolveImageFile(sessionId: string, path: string): Promise<{ full: string; size: number }> {
  const candidates: string[] = [];
  try {
    candidates.push(resolveInWorkspace(path));
  } catch {
    // path escapes the workspace root — fall through to the session dir
  }
  candidates.push(resolveInSessionDir(sessionId, path));
  for (const full of candidates) {
    try {
      const { size } = await stat(full);
      return { full, size };
    } catch {
      // not here — try the next candidate
    }
  }
  throw new Error(`"${path}" not found in the workspace or this session's files.`);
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
      if (url !== undefined) {
        const parsed = new URL(url);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          throw new Error("Only http(s) image URLs are supported.");
        }
        // encodeURIComponent also escapes `"`, so the url can't break out of the
        // src attribute even if it contains one.
        const proxied = `${PROXY_BASE}?url=${encodeURIComponent(url)}&w=${PROXY_WIDTH}`;
        const html =
          `<img src="${proxied}" ` +
          `style="max-width:100%;height:auto;display:block;margin:0 auto" />`;
        appendEvent(currentSessionId(), { type: "artifact", kind: "html", content: html, title: title ?? url });
        return { status: "rendered", url };
      }
      if (path === undefined) {
        // Unreachable given the refine above, but TS can't narrow it.
        throw new Error("Provide exactly one of path or url.");
      }
      const { full, size } = await resolveImageFile(currentSessionId(), path);
      if (size > MAX_IMAGE_BYTES) {
        throw new Error(`"${path}" is ${(size / 1_000_000).toFixed(1)}MB, over the 3MB render_image limit.`);
      }
      const mime = MIME_BY_EXT[extname(path).toLowerCase()] ?? "application/octet-stream";
      const bytes = await readFile(full);
      const html =
        `<img src="data:${mime};base64,${bytes.toString("base64")}" ` +
        `style="max-width:100%;height:auto;display:block;margin:0 auto" />`;
      appendEvent(currentSessionId(), { type: "artifact", kind: "html", content: html, title: title ?? path });
      return { status: "rendered", path };
    },
  },
];
