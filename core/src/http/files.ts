// Files under projects/ and Trash. File bytes are served so a browser never runs them: no sniffing, sandboxed, and as a download when asked.
import { create as contentDisposition } from "content-disposition";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { BoxError } from "../ports/box.ts";
import { confine, Refused } from "../lifecycle/index.ts";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";

const PREVIEW_BYTES = 512 * 1024;
const Id = z.object({ id: z.string().min(1).max(200) });
const Empty = z.object({ id: z.string().min(1).max(200).optional() });
const Path = z.object({ path: z.string().min(1).max(4000) });
const FromTo = z.object({ from: z.string().min(1).max(4000), to: z.string().min(1).max(4000) });

const STATUS: Record<string, 400 | 403 | 404 | 409 | 502 | 507> = {
  not_found: 404,
  outside_root: 400,
  invalid: 400,
  exists: 409,
  is_directory: 409,
  not_directory: 409,
  no_space: 507,
  unreachable: 502,
  permission_denied: 403,
};

function failed(c: Context, e: unknown) {
  if (e instanceof Refused) return c.json({ error: e.message }, 403);
  if (e instanceof BoxError) return c.json({ error: e.message, code: e.code }, STATUS[e.code] ?? 500);
  throw e;
}

/** The type a file is served as: media as itself, HTML only when asked to render, the rest as text. */
export function servedType(name: string, render: boolean): string {
  const t = Bun.file(name).type.split(";")[0]!;
  if (["image/", "video/", "audio/"].some((m) => t.startsWith(m))) return t;
  if (render && t === "text/html") return "text/html; charset=utf-8";
  return "text/plain; charset=utf-8";
}

export function fileRoutes(o: ApiDeps) {
  const { box, lifecycle } = o;
  const app = new Hono();
  const path = (c: Context) => confine(c.req.query("path") ?? "");

  app.get("/files", async (c) => {
    try {
      return c.json(await box.fs({ op: "list", cwd: ".", path: path(c) }));
    } catch (e) {
      return failed(c, e);
    }
  });

  app.get("/files/preview", async (c) => {
    try {
      return c.json(await box.fs({ op: "read", cwd: ".", path: path(c), maxBytes: PREVIEW_BYTES }));
    } catch (e) {
      return failed(c, e);
    }
  });

  app.get("/files/raw", async (c) => {
    try {
      const p = path(c);
      const res = await box.raw(p, c.req.header("range"));
      const name = p.split("/").at(-1) ?? "file";
      const headers = new Headers({
        "x-content-type-options": "nosniff",
        // Sandboxed: an opaque origin with no scripts, framed only by the app, so an HTML or SVG file never acts as Cortex.
        "content-security-policy": "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'",
        "content-type": c.req.query("download") ? "application/octet-stream" : servedType(name, c.req.query("render") === "1"),
        "content-disposition": contentDisposition(name, { type: c.req.query("download") ? "attachment" : "inline" }),
        "cache-control": "private, no-store",
      });
      for (const h of ["content-length", "content-range", "accept-ranges"]) {
        const v = res.headers.get(h);
        if (v) headers.set(h, v);
      }
      return new Response(res.body, { status: res.status, headers });
    } catch (e) {
      return failed(c, e);
    }
  });

  // An upload: the body streams through to the box and is never held here; its bytes are counted as they pass, since a chunked body names no length.
  app.put("/files/raw", async (c) => {
    if (!c.req.raw.body) return c.json({ error: "Send the file as the request body." }, 400);
    const mb = o.settings.get().uploadMb;
    const max = mb * 1024 ** 2;
    const tooBig = () => c.json({ error: `A file can be at most ${mb} MB (Settings, Limits).` }, 413);
    if (Number(c.req.header("content-length")) > max) return tooBig();
    let size = 0;
    const counted = c.req.raw.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, out) {
          size += chunk.byteLength;
          if (size > max) out.error(new Error("too big"));
          else out.enqueue(chunk);
        },
      }),
    );
    try {
      return c.json(await lifecycle.uploadFile(c.req.query("path") ?? "", counted, c.req.query("overwrite") === "1"));
    } catch (e) {
      return size > max ? tooBig() : failed(c, e);
    }
  });

  app.post("/files/folder", async (c) => {
    const b = await body(c, Path);
    if (b instanceof Response) return b;
    try {
      return c.json(await lifecycle.makeFolder(b.path));
    } catch (e) {
      return failed(c, e);
    }
  });

  // A rename is a move within one folder.
  app.post("/files/move", async (c) => {
    const b = await body(c, FromTo);
    if (b instanceof Response) return b;
    try {
      return c.json(await lifecycle.moveFile(b.from, b.to));
    } catch (e) {
      return failed(c, e);
    }
  });

  app.post("/files/copy", async (c) => {
    const b = await body(c, FromTo);
    if (b instanceof Response) return b;
    try {
      return c.json(await lifecycle.copyFile(b.from, b.to));
    } catch (e) {
      return failed(c, e);
    }
  });

  app.delete("/files", async (c) => {
    try {
      return c.json(await lifecycle.trashFile(c.req.query("path") ?? ""));
    } catch (e) {
      return failed(c, e);
    }
  });

  app.get("/trash", async (c) => {
    try {
      return c.json(await lifecycle.trashList());
    } catch (e) {
      return failed(c, e);
    }
  });

  app.post("/trash/restore", async (c) => {
    const b = await body(c, Id);
    if (b instanceof Response) return b;
    try {
      return c.json(await lifecycle.restore(b.id));
    } catch (e) {
      return failed(c, e);
    }
  });

  app.post("/trash/empty", async (c) => {
    const b = await body(c, Empty);
    if (b instanceof Response) return b;
    try {
      return c.json(await lifecycle.emptyTrash(b.id));
    } catch (e) {
      return failed(c, e);
    }
  });

  return app;
}
