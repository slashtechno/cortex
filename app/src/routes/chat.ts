import { Hono } from "hono";
import { createSession, listSessions, getSession, setTitleIfUnset } from "../db/sessions.ts";
import { appendEvent } from "../db/events.ts";
import { startRun } from "../run/startRun.ts";
import { decideApproval } from "../run/resume.ts";
import { requestStop } from "../run/abort.ts";
import { checkPermission } from "../permissions/modes.ts";
import { loadAllApprovedSkills } from "../skills/registry.ts";
import { loadConfig } from "../config/load.ts";

export const chatRoutes = new Hono();

async function currentTools() {
  try {
    return await loadAllApprovedSkills();
  } catch {
    return [];
  }
}

chatRoutes.get("/sessions", (c) => c.json(listSessions()));

chatRoutes.get("/sessions/:id", (c) => {
  const session = getSession(c.req.param("id"));
  return session ? c.json(session) : c.notFound();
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

// Send a message and kick off a run. Returns immediately (202) — the caller
// observes progress via the SSE stream, never this response body. If a run
// is already active for this session, the message is just appended as a
// steer (see run/steering.ts) rather than starting a second run.
chatRoutes.post("/sessions/:id/messages", async (c) => {
  const id = c.req.param("id");
  const session = getSession(id);
  if (!session) return c.notFound();
  const { text } = await c.req.json<{ text?: string }>();
  if (typeof text !== "string" || !text) return c.json({ error: "text is required" }, 400);

  if (session.status === "WAITING_FOR_CONFIRMATION") {
    // Don't call startRun() here — it would force status back to RUNNING out
    // from under the pending approval.requested event (startRun only skips
    // that transition when status is already RUNNING), corrupting the paused
    // run and orphaning whatever decision the human was about to make.
    return c.json({ error: "session is awaiting approval; resolve it before sending a new message" }, 409);
  }

  appendEvent(id, { type: "user.message", text });
  setTitleIfUnset(id, text);

  if (session.status === "RUNNING") {
    return c.json({ queued: true }, 202); // steering — picked up at the next step boundary
  }

  const tools = await currentTools();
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
  const tools = await currentTools();
  decideApproval(id, { callId, approved, scope }, { tools, checkPermission }).catch((err) =>
    console.error("resume error:", err)
  );
  return c.json({ accepted: true }, 202);
});
