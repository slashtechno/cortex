// Files in the box workspace, for the Files panel and the skills editor. The box daemon does the
// reading and writing, so `app` never mounts the workspace.
import { posix } from "node:path";
import * as contentDisposition from "content-disposition";
import { Hono } from "hono";
import { formatBytes, MAX_UPLOAD_BYTES, type FileEntry, type FileScope } from "@cortex/shared";
import { BoxError } from "../box/port.ts";
import { getSession } from "../db/sessions.ts";
import { getProject } from "../projects/projects.ts";
import { getBox } from "../runtime/index.ts";
import { chatDir, projectSharedDir, sharedDirFor, skillsDir, workspaceRoot } from "../workspace/layout.ts";
import { errorMessage } from "./validate.ts";

const CONTENT_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".json": "text/plain; charset=utf-8",
  ".csv": "text/plain; charset=utf-8",
  ".log": "text/plain; charset=utf-8",
};

// The base folder of a scope, or null when there is none (a chat without a project has no project folder).
function scopeDir(scope: string, owner: { sessionId?: string; projectId?: string }): string | null {
  const s = scope as FileScope;
  if (s === "skills") return skillsDir();
  if (s === "chat" && owner.sessionId) return chatDir(owner.sessionId);
  if (s === "project") {
    if (owner.sessionId) return sharedDirFor(owner.sessionId);
    const p = owner.projectId ? getProject(owner.projectId) : null;
    return p ? projectSharedDir(p.slug) : null;
  }
  return null;
}

// A path inside the scope: relative, forward slashes, no way up.
function cleanPath(raw: string | undefined): string | null {
  const p = posix.normalize((raw ?? "").replace(/^\/+/, "") || ".");
  return p === ".." || p.startsWith("../") ? null : p;
}

const safeName = (name: string) =>
  posix
    .basename(name)
    .replace(/[^A-Za-z0-9._ -]/g, "_")
    .slice(0, 200) || "file";

async function entries(base: string, path: string): Promise<FileEntry[]> {
  const fs = getBox().fs(base);
  const list = await fs.listDir(path).catch((e) => (e instanceof BoxError && e.code === "not_found" ? [] : Promise.reject(e)));
  return list
    .filter((f) => f.kind !== "symlink")
    .map((f) => ({
      name: f.name,
      path: posix.join(path === "." ? "" : path, f.name),
      kind: f.kind as "file" | "directory",
      size: f.size,
      updatedAt: new Date(f.mtimeMs).toISOString(),
    }))
    .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "directory" ? -1 : 1));
}

// One set of handlers, mounted for a chat and for a project.
function fileHandlers(app: Hono, prefix: string, owner: (c: any) => { sessionId?: string; projectId?: string } | null) {
  const resolve = (c: any) => {
    const o = owner(c);
    if (!o) return null;
    const base = scopeDir(c.req.query("scope") ?? (o.projectId ? "project" : "chat"), o);
    const path = cleanPath(c.req.query("path"));
    return base && path !== null ? { base, path } : null;
  };

  return app
    .get(`${prefix}/files`, async (c) => {
      const r = resolve(c);
      if (!r) return c.notFound();
      try {
        return c.json(await entries(r.base, r.path));
      } catch (err) {
        return c.json({ error: errorMessage(err) }, 502);
      }
    })
    .get(`${prefix}/files/content`, async (c) => {
      const r = resolve(c);
      if (!r || r.path === ".") return c.notFound();
      try {
        const { body, size } = await getBox().fs(r.base).readStream(r.path);
        if (size > MAX_UPLOAD_BYTES) {
          await body.cancel();
          return c.json({ error: `"${posix.basename(r.path)}" is larger than ${formatBytes(MAX_UPLOAD_BYTES)} and cannot be downloaded here` }, 413);
        }
        const name = posix.basename(r.path);
        const type = CONTENT_TYPES[posix.extname(name).toLowerCase()] ?? "application/octet-stream";
        const inline = type.startsWith("image/") || c.req.query("download") !== "1";
        // The type comes from the extension, never from sniffing: an uploaded .html or .svg must not run as the app.
        const headers: Record<string, string> = { "Content-Type": type, "Content-Length": String(size), "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox" };
        if (!inline || type === "application/octet-stream") headers["Content-Disposition"] = contentDisposition.create(name);
        return new Response(body, { headers });
      } catch {
        return c.notFound();
      }
    })
    // One file per request, as the raw body with its name in the query; the bytes stream to the box and never sit in `app`.
    .post(`${prefix}/files`, async (c) => {
      const r = resolve(c);
      if (!r) return c.notFound();
      const folder = c.req.query("path") ? r.path : (c.req.query("scope") ?? "chat") === "chat" ? "uploads" : ".";
      const rawName = c.req.query("name");
      const body = c.req.raw.body;
      if (!rawName || !body) return c.json({ error: "name and a file body required" }, 400);
      const tooLarge = () => c.json({ error: `"${rawName}" is larger than ${formatBytes(MAX_UPLOAD_BYTES)}` }, 413);
      if (Number(c.req.header("Content-Length")) > MAX_UPLOAD_BYTES) return tooLarge();
      const fs = getBox().fs(r.base);
      try {
        await fs.createDir(folder, { recursive: true });
        const name = safeName(rawName);
        let path = posix.join(folder, name);
        for (let n = 2; await fs.exists(path); n++) path = posix.join(folder, `${posix.parse(name).name}-${n}${posix.parse(name).ext}`);
        await fs.writeStream(path, body, { maxBytes: MAX_UPLOAD_BYTES });
        return c.json({ file: { name: posix.basename(path), path } });
      } catch (err) {
        if (err instanceof BoxError && err.code === "too_large") return tooLarge();
        return c.json({ error: errorMessage(err) }, 502);
      }
    })
    .put(`${prefix}/files/content`, async (c) => {
      const r = resolve(c);
      if (!r || r.path === ".") return c.notFound();
      try {
        const fs = getBox().fs(r.base);
        await fs.createDir(posix.dirname(r.path), { recursive: true });
        await fs.writeFile(r.path, await c.req.text());
        return c.json({ ok: true });
      } catch (err) {
        return c.json({ error: errorMessage(err) }, 502);
      }
    })
    .delete(`${prefix}/files`, async (c) => {
      const r = resolve(c);
      if (!r || r.path === ".") return c.notFound();
      try {
        await getBox().fs(r.base).remove(r.path, { recursive: true });
        return c.json({ deleted: true });
      } catch (err) {
        return c.json({ error: errorMessage(err) }, 502);
      }
    });
}

export const filesRoutes = new Hono();
fileHandlers(filesRoutes, "/sessions/:id", (c) => (getSession(c.req.param("id")) ? { sessionId: c.req.param("id") } : null));
fileHandlers(filesRoutes, "/projects/:id", (c) => (getProject(c.req.param("id")) ? { projectId: c.req.param("id") } : null));
export { workspaceRoot };
