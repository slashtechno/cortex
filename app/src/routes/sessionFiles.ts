import { Hono } from "hono";
import { readFile, stat } from "node:fs/promises";
import { basename, normalize } from "node:path";
import { getSession } from "../db/sessions.ts";
import { listProcesses, markProcessEnded } from "../db/processes.ts";
import { killInExec } from "../execRpc/client.ts";
import { saveUpload, listPending, removePending, classify, mimeTypeFor } from "../attachments/attachments.ts";
import { supportsVision } from "../models/discovery.ts";
import { confineInSessionDir, listSessionFiles, deleteSessionFile } from "../sessionData/store.ts";
import { badRequest, errorMessage } from "./validate.ts";

// Uploads, the session's files, and its background processes.
export const sessionFilesRoutes = new Hono()
  // The human attaching a file to the message about to be sent, not the agent writing one, so no
  // tool-permission tier applies.
  .post("/sessions/:id/upload", async (c) => {
    const id = c.req.param("id");
    const session = getSession(id);
    if (!session) return c.notFound();

    const body = await c.req.parseBody();
    const file = body.file;
    if (!(file instanceof File)) return c.json({ error: "file required" }, 400);

    // Paste and drop can bypass the composer's client-side image check.
    if (classify(file.name) === "image" && !(await supportsVision(session.provider, session.model))) {
      return c.json({ error: `"${file.name}" can't be attached — the current model doesn't support images.` }, 400);
    }

    try {
      return c.json(await saveUpload(id, file.name, new Uint8Array(await file.arrayBuffer())));
    } catch (err) {
      return badRequest(c, err);
    }
  })
  .get("/sessions/:id/upload", (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    return c.json(listPending(id));
  })
  .delete("/sessions/:id/upload/:attachmentId", async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    await removePending(id, c.req.param("attachmentId"));
    return c.json({ ok: true });
  })
  // Every file in the session's data dir, uploaded by the human or created by the agent.
  .get("/sessions/:id/files", async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    return c.json(await listSessionFiles(id));
  })
  // Content-Type comes from the file's kind, never the browser's sniffing or the filename: an
  // uploaded .html or .svg served as-is would run as stored XSS. Non-images download instead of rendering.
  .get("/sessions/:id/files/:path{.+}", async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    try {
      const absPath = await confineInSessionDir(id, normalize(c.req.param("path") ?? ""));
      const bytes = await readFile(absPath);
      const filename = basename(absPath);
      const kind = classify(filename);
      const headers: Record<string, string> = {
        "Content-Type": mimeTypeFor(filename, kind),
        "X-Content-Type-Options": "nosniff",
        // Uploaded content never runs script against the app origin, even if a browser renders it.
        "Content-Security-Policy": "sandbox",
      };
      if (kind !== "image") {
        headers["Content-Disposition"] = `attachment; filename="${filename.replace(/["\r\n]/g, "")}"`;
      }
      return new Response(bytes, { headers });
    } catch {
      return c.notFound();
    }
  })
  .delete("/sessions/:id/files/:path{.+}", async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    const path = normalize(c.req.param("path") ?? "");
    try {
      await stat(await confineInSessionDir(id, path));
    } catch {
      return c.notFound();
    }
    await deleteSessionFile(id, path);
    return c.json({ deleted: true });
  })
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
      // Usually the session's sandbox is already gone.
      return c.json({ error: errorMessage(err) }, 502);
    }
  });
