import { Hono } from "hono";
import type { ContextBreakdown } from "@cortex/shared";
import { z } from "zod";
import { jsonBody, errorMessage } from "./validate.ts";
import { getSession } from "../db/sessions.ts";
import { getRuntime } from "../runtime/index.ts";
import { ChatError, conversationOf, sendMessage, stopChat, systemMessage } from "../sessions/service.ts";

const sendSchema = z.object({ text: z.string().default(""), requestId: z.string().min(1).max(100), attachments: z.array(z.string()).max(20).optional() });
const approvalSchema = z.object({ answer: z.enum(["approve", "reject"]) });

const failure = (c: any, err: unknown) => (err instanceof ChatError ? c.json({ error: err.message }, err.status) : c.json({ error: errorMessage(err) }, 500));

// Message, stop, resume, compact and approval routes: everything that starts, steers or ends a run.
export const sessionRunRoutes = new Hono()
  // Returns 202 once the message is stored; progress arrives over the stream. A message to a running chat steers it.
  .post("/sessions/:id/messages", jsonBody(sendSchema), async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    try {
      const outcome = await sendMessage(id, c.req.valid("json"));
      return c.json(outcome === "started" ? { started: true } : { queued: true }, 202);
    } catch (err) {
      return failure(c, err);
    }
  })
  .post("/sessions/:id/stop", async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    try {
      await stopChat(id);
      return c.json({ stopped: true });
    } catch (err) {
      return failure(c, err);
    }
  })
  // After an ERROR: run again over the conversation as it stands.
  .post("/sessions/:id/resume", async (c) => {
    const id = c.req.param("id");
    const session = getSession(id);
    if (!session) return c.notFound();
    if (session.status !== "ERROR") return c.json({ error: `cannot resume a chat that is ${session.status}` }, 409);
    try {
      await getRuntime().submit(conversationOf(id), {
        text: systemMessage("system", "Continue from where you stopped."),
        requestId: crypto.randomUUID(),
        whenBusy: "reject",
      });
      return c.json({ started: true }, 202);
    } catch (err) {
      return failure(c, err);
    }
  })
  // Summarizes older history now. Only between runs; [agent].auto_compact governs compaction inside a run.
  .post("/sessions/:id/compact", async (c) => {
    const id = c.req.param("id");
    const session = getSession(id);
    if (!session) return c.notFound();
    if (session.status === "RUNNING") return c.json({ error: "cannot compact while the chat is running" }, 409);
    try {
      await getRuntime().compact(conversationOf(id));
      return c.json({ compacted: true });
    } catch (err) {
      return c.json({ error: errorMessage(err) }, 502);
    }
  })
  // Where the newest request's tokens went, for the context ring's details.
  .get("/sessions/:id/context", async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    try {
      const [view, footprint] = await Promise.all([getRuntime().view(conversationOf(id)), getRuntime().footprint(conversationOf(id))]);
      const used = view.contextTokens;
      const breakdown: ContextBreakdown = {
        ...(used !== undefined ? { used } : {}),
        ...(view.contextWindow ? { window: view.contextWindow } : {}),
        ...footprint,
        messages: used === undefined ? 0 : Math.max(0, used - footprint.system - footprint.tools),
      };
      return c.json(breakdown);
    } catch (err) {
      return c.json({ error: errorMessage(err) }, 502);
    }
  })
  .post("/sessions/:id/approvals/:approvalId", jsonBody(approvalSchema), async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    try {
      await getRuntime().decide(conversationOf(id), c.req.param("approvalId"), c.req.valid("json").answer);
      return c.json({ accepted: true }, 202);
    } catch (err) {
      return c.json({ error: errorMessage(err) }, 404);
    }
  });
