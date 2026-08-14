import { Hono } from "hono";
import { readFile } from "node:fs/promises";
import { normalize } from "node:path";
import {
  createSession,
  listSessions,
  getSession,
  setTitleIfUnset,
  renameSession,
  deleteSession,
  setRealBrowserEnabled,
  setHeartbeat,
} from "../db/sessions.ts";
import { appendEvent } from "../db/events.ts";
import { startRun } from "../run/startRun.ts";
import { decideApproval } from "../run/resume.ts";
import { requestStop } from "../run/abort.ts";
import { checkPermission } from "../permissions/modes.ts";
import { assembleTools, filterToolsForMode } from "../tools/index.ts";
import { loadConfig } from "../config/load.ts";
import { saveUpload, listPending, removePending, popPending, classify, mimeTypeFor } from "../attachments/attachments.ts";
import { supportsVision } from "../models/capabilities.ts";
import { resolveInSessionDir, listSessionFiles } from "../sessionData/store.ts";

export const chatRoutes = new Hono();

async function currentTools(mode: "basic" | "ask" | "dangerous") {
  try {
    return filterToolsForMode((await assembleTools()).tools, mode);
  } catch {
    return [];
  }
}

chatRoutes.get("/sessions", (c) => c.json(listSessions()));

chatRoutes.get("/sessions/:id", (c) => {
  const session = getSession(c.req.param("id"));
  return session ? c.json(session) : c.notFound();
});

chatRoutes.patch("/sessions/:id/title", async (c) => {
  const id = c.req.param("id");
  if (!getSession(id)) return c.notFound();
  const { title } = await c.req.json<{ title?: string }>();
  if (!title?.trim()) return c.json({ error: "title required" }, 400);
  try {
    return c.json(renameSession(id, title));
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

chatRoutes.delete("/sessions/:id", (c) => {
  const id = c.req.param("id");
  if (!getSession(id)) return c.notFound();
  deleteSession(id);
  return c.json({ deleted: true });
});

// Explicit per-session opt-in for real-browser mode — see permissions/
// modes.ts's isRealBrowserActive and browser/agentBrowser.ts's module
// docstring for why this is a deliberate, narrow "attach to the user's own
// browser" exception rather than something auto-detected.
chatRoutes.patch("/sessions/:id/real-browser", async (c) => {
  const id = c.req.param("id");
  if (!getSession(id)) return c.notFound();
  const { enabled } = await c.req.json<{ enabled?: boolean }>();
  if (typeof enabled !== "boolean") return c.json({ error: "enabled (boolean) required" }, 400);
  return c.json(setRealBrowserEnabled(id, enabled));
});

// Human-facing equivalent of the set_heartbeat tool — same underlying
// setHeartbeat() call, reachable from the chat UI without the agent's
// involvement.
chatRoutes.patch("/sessions/:id/heartbeat", async (c) => {
  const id = c.req.param("id");
  if (!getSession(id)) return c.notFound();
  const { enabled, intervalMinutes } = await c.req.json<{ enabled?: boolean; intervalMinutes?: number }>();
  if (typeof enabled !== "boolean") return c.json({ error: "enabled (boolean) required" }, 400);
  try {
    return c.json(setHeartbeat(id, { enabled, intervalMinutes }));
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

chatRoutes.post("/sessions", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const cfg = await loadConfig();
  const provider = body.provider ?? cfg.model?.provider ?? "ollama-cloud";
  const model = body.model ?? cfg.model?.name ?? "deepseek-v4-flash";
  const mode = body.mode ?? cfg.auth?.default_mode ?? "basic";
  const session = createSession({ provider, model, mode, trigger: "chat", title: body.title });
  return c.json(session);
});

// Attach a file to the message about to be sent. Runs in every mode tier
// the same way — see attachments.ts's module docstring for why this isn't
// gated behind any tool-permission tier (it's the human attaching a file,
// not the agent choosing to write one).
chatRoutes.post("/sessions/:id/upload", async (c) => {
  const id = c.req.param("id");
  const session = getSession(id);
  if (!session) return c.notFound();

  const body = await c.req.parseBody();
  const file = body.file;
  if (!(file instanceof File)) return c.json({ error: "file required" }, 400);

  // Server-side defense in depth for images — the composer already disables
  // image attach for non-vision models, but paste/drop can bypass a
  // client-side-only check.
  if (classify(file.name) === "image" && !(await supportsVision(session.provider, session.model))) {
    return c.json({ error: `"${file.name}" can't be attached — the current model doesn't support images.` }, 400);
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const meta = await saveUpload(id, file.name, bytes);
    return c.json(meta);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

chatRoutes.get("/sessions/:id/upload", (c) => c.json(listPending(c.req.param("id"))));

chatRoutes.delete("/sessions/:id/upload/:attachmentId", async (c) => {
  await removePending(c.req.param("id"), c.req.param("attachmentId"));
  return c.json({ ok: true });
});

// Lists every file in a session's data dir — both human uploads and
// agent-created files (session_files_write/render_artifact's path variant)
// — for the web UI's files panel (see @cortex/shared's SessionFileMeta).
chatRoutes.get("/sessions/:id/files", async (c) => {
  const id = c.req.param("id");
  if (!getSession(id)) return c.notFound();
  return c.json(await listSessionFiles(id));
});

// Serves a session file's bytes back (thumbnails/previews in chat history
// and the files panel, or downloading a non-previewable file). Scoped to
// exactly this session's data dir — resolveInSessionDir's escape guard
// (sessionData/store.ts) is the same one every session_files_* tool call
// goes through, so a request that would escape the dir 404s instead of
// reading outside it.
//
// Content-Type is derived from `kind`, NEVER left for the browser to sniff
// from bytes or trust from the filename's extension — an uploaded .html or
// .svg (classified "text"/"other" by attachments.ts, never "image") must
// never come back as text/html or image/svg+xml, or opening its raw URL
// directly executes it as stored XSS. nosniff backstops that even for the
// one MIME type we DO declare, and non-image kinds get an attachment
// disposition so navigating to the URL downloads instead of rendering.
// (Agent-authored HTML/SVG artifacts get real inline rendering, but only
// inside the sandboxed srcDoc iframe the web UI builds client-side — never
// through this route, which stays inert for every kind.)
chatRoutes.get("/sessions/:id/files/:path{.+}", async (c) => {
  const id = c.req.param("id");
  if (!getSession(id)) return c.notFound();
  let absPath: string;
  try {
    absPath = resolveInSessionDir(id, normalize(c.req.param("path") ?? ""));
  } catch {
    return c.notFound();
  }
  try {
    const bytes = await readFile(absPath);
    const filename = absPath.split("/").pop() ?? "file";
    const kind = classify(filename);
    const headers: Record<string, string> = {
      "Content-Type": mimeTypeFor(filename, kind),
      "X-Content-Type-Options": "nosniff",
    };
    if (kind !== "image") {
      headers["Content-Disposition"] = `attachment; filename="${filename.replace(/"/g, "")}"`;
    }
    return new Response(bytes, { headers });
  } catch {
    return c.notFound();
  }
});

// Send a message and kick off a run. Returns immediately (202) — the caller
// observes progress via the SSE stream, never this response body. If a run
// is already active for this session, the message is just appended as a
// steer (see run/steering.ts) rather than starting a second run.
chatRoutes.post("/sessions/:id/messages", async (c) => {
  const id = c.req.param("id");
  const session = getSession(id);
  if (!session) return c.notFound();
  const { text } = await c.req.json<{ text?: string }>();

  // An attachment-only send with no caption is a normal thing to want
  // ("look at this") — only reject a truly empty send.
  const attachments = popPending(id);
  if ((typeof text !== "string" || !text.trim()) && attachments.length === 0) {
    return c.json({ error: "text or an attachment is required" }, 400);
  }
  const messageText = typeof text === "string" ? text : "";

  if (session.status === "WAITING_FOR_CONFIRMATION") {
    // Don't call startRun() here — it would force status back to RUNNING out
    // from under the pending approval.requested event (startRun only skips
    // that transition when status is already RUNNING), corrupting the paused
    // run and orphaning whatever decision the human was about to make.
    return c.json({ error: "session is awaiting approval; resolve it before sending a new message" }, 409);
  }

  appendEvent(id, { type: "user.message", text: messageText, attachments: attachments.length ? attachments : undefined });
  // An attachment-only send needs something other than an empty string to
  // title the session — filenames are the only signal available.
  setTitleIfUnset(id, messageText.trim() || attachments.map((a) => a.filename).join(", "));

  if (session.status === "RUNNING") {
    return c.json({ queued: true }, 202); // steering — picked up at the next step boundary
  }

  const tools = await currentTools(session.mode);
  startRun(id, { tools, checkPermission }).catch((err) => console.error("run error:", err));
  return c.json({ started: true }, 202);
});

chatRoutes.post("/sessions/:id/stop", (c) => {
  const ok = requestStop(c.req.param("id"));
  return c.json({ stopped: ok });
});

chatRoutes.post("/sessions/:id/approvals/:callId", async (c) => {
  const id = c.req.param("id");
  const callId = c.req.param("callId");
  const { approved, scope } = await c.req.json<{ approved: boolean; scope: "once" | "session" }>();
  const session = getSession(id);
  if (!session) return c.notFound();
  const tools = await currentTools(session.mode);
  decideApproval(id, { callId, approved, scope }, { tools, checkPermission }).catch((err) =>
    console.error("resume error:", err)
  );
  return c.json({ accepted: true }, 202);
});
