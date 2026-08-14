// render_artifact — the ephemeral counterpart to session_files_write's
// display:true. For content that doesn't need to be a durable, named file
// (a mermaid diagram turned from prose, a quick HTML/SVG preview), this
// appends straight to the session's event log and rides the same SSE tail
// every chat message already streams over — no session-data file, no new
// delivery mechanism, just another event type. Ported from the old Python
// stack's render_artifact tool (src/cortex/agent/artifacts.py, pre-rewrite);
// the in-memory/TTL'd side-store it used is gone because the durable event
// log already gives replay-on-reload for free.
//
// render_image is the narrow counterpart: render_artifact's kind:"html" can
// show an image too (an <img> with a hand-built base64 data URI), but that
// leaves the model free to draw an illustration and call it a photo instead
// of embedding real bytes. render_image can't be misused that way — it only
// accepts a path, reads the bytes itself, and emits the same artifact event
// under the hood, so there's no new rendering path to maintain.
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

// attachments.ts's map covers the formats an uploaded file can be — svg and
// bmp aren't in it because attachments.ts deliberately serves .svg as inert
// application/octet-stream (a raw upload URL a user might open directly is
// real XSS risk). That risk doesn't apply here: render_image's bytes only
// ever land inside render_artifact's already-sandboxed, allow-scripts-only
// iframe, the same containment any model-authored render_artifact HTML/SVG
// content already runs under.
const MIME_BY_EXT: Record<string, string> = { ...IMAGE_EXT_MIME, ".bmp": "image/bmp", ".svg": "image/svg+xml" };

// Workspace first (where a downloaded/generated file usually lands), then
// THIS session's own files — same two roots workspace_read/session_files_read
// each expose individually; this just tries both so the model doesn't have
// to guess which one a path is in, the exact ambiguity that caused the
// original workspace_exec detour this tool exists to short-circuit. stat
// (not readFile) so an oversized file is caught before its bytes are read.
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
