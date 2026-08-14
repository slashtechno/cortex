// render_artifact is the ephemeral counterpart to session_files_write's display:true:
// content that doesn't need a durable file rides the session's event log as its own event type.
// render_image exists so the model can't pass off a hand-drawn <img> as a real photo — it only
// accepts a path, reads the bytes itself, and emits the same artifact event under the hood.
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

const renderImageSchema = z.object({ path: z.string(), title: z.string().optional() });

const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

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
    capability: null,
    execute: async (args: unknown) => {
      const { kind, content, title } = artifactSchema.parse(args);
      appendEvent(currentSessionId(), { type: "artifact", kind, content, title });
      return { status: "rendered", kind };
    },
  },
  {
    name: "render_image",
    description:
      "Show an image file inline in the chat, given its path — checks the code execution sandbox first, then " +
      "THIS session's own files, so you don't need to know which one it's in. Reads the bytes itself; don't " +
      "base64-encode it yourself. Max 3MB. Args: path (string), title (string, optional).",
    inputSchema: renderImageSchema,
    capability: null,
    execute: async (args: unknown) => {
      const { path, title } = renderImageSchema.parse(args);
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
