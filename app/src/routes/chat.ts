import { Hono } from "hono";
import type { MiddlewareHandler } from "hono/types";
import { z } from "zod";
import { readFile, stat } from "node:fs/promises";
import { normalize } from "node:path";
import { jsonBody } from "./validate.ts";
import {
  createSession,
  listSessions,
  getSession,
  setTitleIfUnset,
  setAiTitleIfUnchanged,
  renameSession,
  deleteSession,
  setRealBrowserEnabled,
  setHeartbeat,
} from "../db/sessions.ts";
import { generateSessionTitle } from "../sessions/generateTitle.ts";
import { appendEvent, getSnapshot, truncateEventsAfter } from "../db/events.ts";
import { listProcesses, markProcessEnded } from "../db/processes.ts";
import { killInExec } from "../execRpc/client.ts";
import { startRun } from "../run/startRun.ts";
import { decideApproval } from "../run/resume.ts";
import { requestStop, isRunning, registerRun, unregisterRun } from "../run/abort.ts";
import { checkPermission } from "../permissions/tiers.ts";
import { currentTools } from "../tools/index.ts";
import { loadConfig, requireDefaultModel } from "../config/load.ts";
import { saveUpload, listPending, removePending, popPending, classify, mimeTypeFor } from "../attachments/attachments.ts";
import { supportsVision } from "../models/discovery.ts";
import { resolveInSessionDir, listSessionFiles, deleteSessionFile } from "../sessionData/store.ts";
import { compactSession } from "../run/compact.ts";
import { computeContextBreakdown } from "../run/contextBreakdown.ts";

const titleSchema = z.object({ title: z.string().optional() });
const realBrowserSchema = z.object({ enabled: z.boolean().optional() });
const heartbeatSchema = z.object({ enabled: z.boolean().optional(), intervalMinutes: z.number().optional() });
const sessionCreateSchema = z.object({
  provider: z.string().optional(),
  model: z.string().optional(),
  reasoningEffort: z.string().optional(),
  title: z.string().optional(),
});
const messageTextSchema = z.object({ text: z.string().optional() });
const approvalSchema = z.object({ approved: z.boolean() });

// Like jsonBody, but a missing/empty/malformed body is treated as `{}` rather than rejected —
// preserves the old `await c.req.json().catch(() => ({}))` "never reject, just default"
// behavior for session creation. hono/validator's own "json" target throws a 400 on unparseable
// JSON before our validation function ever runs, so it can't be used here; this reads and
// parses the body itself instead.
function defaultingJsonBody<T extends z.ZodTypeAny>(
  schema: T
): MiddlewareHandler<any, string, { in: { json: z.input<T> }; out: { json: z.output<T> } }> {
  return async (c, next) => {
    let raw: unknown = {};
    try {
      const text = await c.req.text();
      raw = text ? JSON.parse(text) : {};
    } catch {
      raw = {};
    }
    const parsed = schema.safeParse(raw);
    const value: z.output<T> = parsed.success ? parsed.data : schema.parse({});
    c.req.addValidatedData("json", value as {});
    await next();
  };
}

// Chained (not `x.get(...)` statements) — Hono's RPC client only infers
// types for routes registered in one continuous expression like this.
export const chatRoutes = new Hono()
  .get("/sessions", (c) => c.json(listSessions()))
  .get("/sessions/:id", (c) => {
    const session = getSession(c.req.param("id"));
    return session ? c.json(session) : c.notFound();
  })
  // Context-window usage breakdown for the chat UI's context indicator — same budget math
  // messages.ts already uses to decide when to auto-compact, just exposed per-category.
  .get("/sessions/:id/context", async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    try {
      return c.json(await computeContextBreakdown(id));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  })
  .patch("/sessions/:id/title", jsonBody(titleSchema), async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    const { title } = c.req.valid("json");
    if (!title?.trim()) return c.json({ error: "title required" }, 400);
    try {
      return c.json(renameSession(id, title));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  })
  .delete("/sessions/:id", async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    await deleteSession(id);
    return c.json({ deleted: true });
  })
  // Explicit per-session opt-in for real-browser mode — a deliberate, narrow "attach to the
  // user's own browser" exception rather than something auto-detected.
  .patch("/sessions/:id/real-browser", jsonBody(realBrowserSchema), async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    const { enabled } = c.req.valid("json");
    if (typeof enabled !== "boolean") return c.json({ error: "enabled (boolean) required" }, 400);
    return c.json(setRealBrowserEnabled(id, enabled));
  })
  // Human-facing equivalent of the set_heartbeat tool, reachable without the agent's involvement.
  .patch("/sessions/:id/heartbeat", jsonBody(heartbeatSchema), async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    const { enabled, intervalMinutes } = c.req.valid("json");
    if (typeof enabled !== "boolean") return c.json({ error: "enabled (boolean) required" }, 400);
    try {
      return c.json(setHeartbeat(id, { enabled, intervalMinutes }));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  })
  .post(
    "/sessions",
    defaultingJsonBody(sessionCreateSchema),
    async (c) => {
      const body = c.req.valid("json");
      const cfg = await loadConfig();
      const defaults = requireDefaultModel(cfg);
      const provider = body.provider ?? defaults.provider;
      const model = body.model ?? defaults.name;
      // "" is config.toml's "explicitly cleared" sentinel (see routes/settings.ts) -- `||`, not
      // `??`, so it collapses to null instead of getting stored verbatim in the session's own column.
      const reasoningEffort = body.reasoningEffort ?? cfg.model?.reasoning_effort ?? undefined;
      const session = createSession({
        provider,
        model,
        reasoningEffort: reasoningEffort || null,
        trigger: "chat",
        title: body.title,
      });
      return c.json(session);
    }
  )
  // Attach a file to the message about to be sent. Not gated behind any tool-permission tier —
  // it's the human attaching a file, not the agent choosing to write one.
  .post("/sessions/:id/upload", async (c) => {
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
  })
  .get("/sessions/:id/upload", (c) => c.json(listPending(c.req.param("id"))))
  .delete("/sessions/:id/upload/:attachmentId", async (c) => {
    await removePending(c.req.param("id"), c.req.param("attachmentId"));
    return c.json({ ok: true });
  })
  // Lists every file in a session's data dir — human uploads and agent-created files — for
  // the web UI's files panel.
  .get("/sessions/:id/files", async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    return c.json(await listSessionFiles(id));
  })
  // Human-facing counterpart to tools/processes.ts's list_processes/kill_process — previously
  // the agent could see and kill its own spawned background processes (spawn_process's "outlive
  // the turn" primitive) but a human could only ask it to, since no route or UI exposed either.
  .get("/sessions/:id/processes", (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    return c.json({ processes: listProcesses(id) });
  })
  .post("/sessions/:id/processes/:processId/kill", async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    const processId = c.req.param("processId");
    try {
      const killed = await killInExec(id, processId);
      if (killed) markProcessEnded(processId);
      return c.json({ killed });
    } catch (err) {
      // Most commonly: the session's sandbox container is already gone (session ended, or the
      // process outlived it and the container was torn down) — kill_process (tools/processes.ts)
      // hits the same case from the agent's side, where it surfaces as a normal tool error
      // instead of a raw 500 here.
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 502);
    }
  })
  // Serves a session file's bytes back. Scoped to exactly this session's data dir —
  // resolveInSessionDir's escape guard is the same one every session_files_* tool call goes
  // through, so an escaping request 404s instead of reading outside it.
  //
  // Content-Type is derived from `kind`, never left for the browser to sniff or trust from the
  // filename's extension — an uploaded .html/.svg must never come back as text/html or
  // image/svg+xml, or opening its raw URL directly executes it as stored XSS. nosniff backstops
  // that, and non-image kinds get an attachment disposition so the URL downloads, not renders.
  .get("/sessions/:id/files/:path{.+}", async (c) => {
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
  })
  // Human-facing counterpart to session_files_delete — same escape guard as the GET above,
  // scoped to exactly this session's data dir.
  .delete("/sessions/:id/files/:path{.+}", async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    const path = normalize(c.req.param("path") ?? "");
    let absPath: string;
    try {
      absPath = resolveInSessionDir(id, path);
    } catch {
      return c.notFound();
    }
    try {
      await stat(absPath);
    } catch {
      return c.notFound();
    }
    await deleteSessionFile(id, path);
    return c.json({ deleted: true });
  })
  // Send a message and kick off a run. Returns immediately (202) — the caller observes
  // progress via the SSE stream. If a run is already active, the message is appended as a
  // steer instead of starting a second run.
  .post("/sessions/:id/messages", jsonBody(messageTextSchema), async (c) => {
    const id = c.req.param("id");
    const session = getSession(id);
    if (!session) return c.notFound();
    const { text } = c.req.valid("json");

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
    // isRunning here (with status still IDLE/FINISHED) means an on-demand compact holds the run
    // registry — see the /compact handler below. Reject outright rather than queuing: unlike the
    // status === "RUNNING" queue path, there's no run loop underway to pick a steered message up.
    if (session.status !== "RUNNING" && isRunning(id)) {
      return c.json({ error: "session is compacting; wait for it to finish before sending a new message" }, 409);
    }

    appendEvent(id, {
      type: "user.message",
      text: messageText,
      attachments: attachments.length ? attachments : undefined,
      interrupted: session.status === "RUNNING" ? true : undefined,
    });
    // An attachment-only send needs something other than an empty string to
    // title the session — filenames are the only signal available.
    const titleSeed = messageText.trim() || attachments.map((a) => a.filename).join(", ");
    const fallbackTitle = setTitleIfUnset(id, titleSeed);
    // Fire-and-forget: the fallback title above is already in place, so a slow/failed AI
    // title never blocks or breaks the send — it just quietly upgrades the title later.
    if (fallbackTitle) {
      generateSessionTitle(titleSeed)
        .then((aiTitle) => aiTitle && setAiTitleIfUnchanged(id, fallbackTitle, aiTitle))
        .catch(() => {});
    }

    if (session.status === "RUNNING") {
      return c.json({ queued: true }, 202); // steering — picked up at the next step boundary
    }

    const tools = await currentTools();
    startRun(id, { tools, checkPermission }).catch((err) => console.error("run error:", err));
    return c.json({ started: true }, 202);
  })
  // Edit-and-resend or plain retry, both as "truncate to just after this seq, optionally append
  // new user text, call startRun again" — the same "adjust durable events, re-enter startRun"
  // shape decideApproval already uses to resume a paused run. `seq` must belong to a
  // user.message event, anywhere in the conversation — truncation doesn't care how far back.
  .post("/sessions/:id/messages/:seq/retry", jsonBody(messageTextSchema), async (c) => {
    const id = c.req.param("id");
    const seq = Number(c.req.param("seq"));
    const session = getSession(id);
    if (!session) return c.notFound();
    if (!Number.isInteger(seq) || seq < 1) return c.json({ error: "invalid seq" }, 400);
    if (session.status === "RUNNING" || session.status === "WAITING_FOR_CONFIRMATION") {
      return c.json({ error: `cannot edit/retry while session is ${session.status}` }, 409);
    }
    if (isRunning(id)) {
      return c.json({ error: "session is compacting; wait for it to finish before editing/retrying" }, 409);
    }

    const anchor = getSnapshot(id).find((e) => e.seq === seq);
    if (!anchor || anchor.payload.type !== "user.message") {
      return c.json({ error: "seq must reference a user message" }, 400);
    }

    const { text } = c.req.valid("json");
    if (typeof text === "string" && text.trim()) {
      // Edit: replace the anchor message itself, keep its attachments — the old row referencing
      // them is being truncated away too, so their files must be excluded from cleanup or the
      // re-appended message below would point at bytes that no longer exist.
      const keepRelPaths = (anchor.payload.attachments ?? []).map((a) => a.relPath);
      await truncateEventsAfter(id, seq - 1, { keepRelPaths });
      appendEvent(id, { type: "user.message", text, attachments: anchor.payload.attachments });
    } else {
      // Plain retry: keep the anchor message, drop everything after it.
      await truncateEventsAfter(id, seq);
    }

    const tools = await currentTools();
    startRun(id, { tools, checkPermission }).catch((err) => console.error("run error:", err));
    return c.json({ started: true }, 202);
  })
  .post("/sessions/:id/stop", (c) => {
    const ok = requestStop(c.req.param("id"));
    return c.json({ stopped: ok });
  })
  // On-demand compaction: summarizes everything up through the session's current latest event
  // into one history.compacted event, which buildMessages (run/messages.ts) then replays in
  // place of the raw history it covers. Gated to IDLE/FINISHED, same as updateSessionSettings —
  // this is the human-triggered path, so it only needs to be callable between runs, the same
  // window session settings are editable in (run/loop.ts's own auto-compact path runs mid-run,
  // at the top of a turn, which is a different, already-safe call site — see run/compact.ts).
  // Always available regardless of [agent].auto_compact — that setting only governs
  // auto-compaction inside a run.
  .post("/sessions/:id/compact", async (c) => {
    const id = c.req.param("id");
    const session = getSession(id);
    if (!session) return c.notFound();
    if (session.status !== "IDLE" && session.status !== "FINISHED") {
      return c.json({ error: `cannot compact while session is ${session.status}` }, 409);
    }
    // Same check-then-register pattern as startRun.ts, over the same registry: a run and a
    // compact are mutually exclusive, so both need to be visible to each other's guard. Checking
    // and registering back-to-back with no `await` between closes the window where two calls
    // (a concurrent compact, or a message send that hasn't yet checked isRunning above) could
    // both see themselves as clear to proceed.
    if (isRunning(id)) {
      return c.json({ error: "a run or compaction is already active for this session" }, 409);
    }
    const controller = registerRun(id);
    // Registering makes /sessions/:id/stop's requestStop() report success for this session —
    // wire its controller into the actual call so that's true, not just a status-map fiction.
    const signal = AbortSignal.any([c.req.raw.signal, controller.signal]);

    try {
      const result = await compactSession(
        id,
        session.provider,
        session.model,
        signal,
        session.reasoningEffort ?? undefined
      );
      if (!result) return c.json({ error: "nothing new to compact" }, 400);
      return c.json(result);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 502);
    } finally {
      unregisterRun(id);
    }
  })
  .post("/sessions/:id/approvals/:callId", jsonBody(approvalSchema), async (c) => {
    const id = c.req.param("id");
    const callId = c.req.param("callId");
    const { approved } = c.req.valid("json");
    const session = getSession(id);
    if (!session) return c.notFound();
    const tools = await currentTools();
    decideApproval(id, { callId, approved }, { tools, checkPermission }).catch((err) =>
      console.error("resume error:", err)
    );
    return c.json({ accepted: true }, 202);
  });
