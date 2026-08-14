// render_artifact — the ephemeral counterpart to session_files_write's
// display:true. For content that doesn't need to be a durable, named file
// (a mermaid diagram turned from prose, a quick HTML/SVG preview), this
// appends straight to the session's event log and rides the same SSE tail
// every chat message already streams over — no session-data file, no new
// delivery mechanism, just another event type. Ported from the old Python
// stack's render_artifact tool (src/cortex/agent/artifacts.py, pre-rewrite);
// the in-memory/TTL'd side-store it used is gone because the durable event
// log already gives replay-on-reload for free.
import { z } from "zod";
import type { ToolDef } from "../run/loop.ts";
import { currentSessionId } from "../run/context.ts";
import { appendEvent } from "../db/events.ts";
import { ArtifactKind } from "@cortex/shared";

const schema = z.object({
  kind: ArtifactKind,
  content: z.string().min(1),
  title: z.string().optional(),
});

export const artifactTools: ToolDef[] = [
  {
    name: "render_artifact",
    description:
      "Show a diagram or HTML/SVG/markdown preview inline in the chat, without saving it as a file — it will " +
      "NOT appear in the session's files panel and can't be reopened later except by scrolling back to this " +
      "message. Use this for content that's disposable (a mermaid diagram turned from prose, a quick preview) " +
      "rather than something the user should be able to find again later (use session_files_write with " +
      "display:true for that instead — same inline card, but it also persists as a real file). HTML/SVG " +
      "render in a sandboxed, network-isolated iframe with NO access to the session, the workspace, or any " +
      "authenticated/external request — an <img src=\"...\"> pointing at a workspace path, a session file, or " +
      "an external URL will silently fail to load (an external URL may also be blocked by the source site's " +
      "own hotlink protection even when it works standalone). The ONLY reliable way to include an image is to " +
      "read its bytes yourself (workspace_read/session_files_read) and inline them as a base64 data URI — " +
      "e.g. <img src=\"data:image/png;base64,...\">. Args: kind ('html' | 'svg' | 'markdown' | 'mermaid'), " +
      "content (string — the full content, e.g. a complete HTML document), title (string, optional, shown " +
      "above the preview).",
    inputSchema: schema,
    capability: null,
    execute: async (args: unknown) => {
      const { kind, content, title } = schema.parse(args);
      appendEvent(currentSessionId(), { type: "artifact", kind, content, title });
      return { status: "rendered", kind };
    },
  },
];
