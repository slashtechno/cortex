// Files under projects/ and Trash. File bytes are served so a browser never runs them: no sniffing, sandboxed, and as a download when asked.
import { Hono, type Context } from "hono";
import { z } from "zod";
import { BoxError } from "../ports/box.ts";
import { confine, Refused } from "../lifecycle/index.ts";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";

const PREVIEW_BYTES = 512 * 1024;
const Id = z.object({ id: z.string().min(1).max(200) });
const Empty = z.object({ id: z.string().min(1).max(200).optional() });

const STATUS: Record<string, 400 | 404 | 409 | 502 | 507> = { not_found: 404, outside_root: 400, invalid: 400, exists: 409, is_directory: 409, not_directory: 409, no_space: 507, unreachable: 502 };

function failed(c: Context, e: unknown) {
  if (e instanceof Refused) return c.json({ error: e.message }, 403);
  if (e instanceof BoxError) return c.json({ error: e.message, code: e.code }, STATUS[e.code] ?? 500);
  throw e;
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
      const res = await box.raw(p);
      const name = p.split("/").at(-1) ?? "file";
      const headers = new Headers({
        "x-content-type-options": "nosniff",
        "content-security-policy": "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
        "content-type": c.req.query("download") ? "application/octet-stream" : (Bun.file(name).type.startsWith("image/") && !name.endsWith(".svg") ? Bun.file(name).type : "text/plain; charset=utf-8"),
        "content-disposition": `${c.req.query("download") ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(name)}`,
        "cache-control": "private, no-store",
      });
      const len = res.headers.get("content-length");
      if (len) headers.set("content-length", len);
      return new Response(res.body, { headers });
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
