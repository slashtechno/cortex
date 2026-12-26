// Files of projects, tasks and apps, and Trash. File bytes are served so a browser never runs them: no sniffing, sandboxed, and as a download when asked.
import { posix } from "node:path";
import { projectFolder } from "@cortex/shared";
import { create as contentDisposition } from "content-disposition";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { ON_EXISTS } from "@cortex/shared";
import { BoxError } from "../ports/box.ts";
import { confine } from "../lifecycle/index.ts";
import { attachment } from "./attachment.ts";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";

const PREVIEW_BYTES = 512 * 1024;
const Id = z.object({ id: z.string().min(1).max(200) });
const Empty = z.object({ id: z.string().min(1).max(200).optional() });
const Path = z.object({ path: z.string().min(1).max(4000) });
const Exists = z.enum(ON_EXISTS).default("refuse");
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

/** The type a file is served as: media as itself, HTML only when asked to render, the rest as text. */
export function servedType(name: string, render: boolean): string {
  const t = Bun.file(name).type.split(";")[0]!;
  if (["image/", "video/", "audio/"].some((m) => t.startsWith(m))) return t;
  if (render && t === "text/html") return "text/html; charset=utf-8";
  return "text/plain; charset=utf-8";
}

/** Points a rendered page's links to other sites at a new tab, since the preview's frame may show only Cortex. */
function outwardLinks(page: Response, address: string): Response {
  const home = new URL(address).origin;
  const rewriter = new HTMLRewriter().on("a[href]", {
    element(a) {
      const to = URL.parse(a.getAttribute("href")!, address);
      if (to && to.origin !== home) a.setAttribute("target", "_blank").setAttribute("rel", "noreferrer");
    },
  });
  return rewriter.transform(page);
}

export function fileRoutes(o: ApiDeps) {
  const { box, lifecycle } = o;
  const app = new Hono();
  app.onError((e, c) => {
    if (e instanceof BoxError) return c.json({ error: e.message, code: e.code }, STATUS[e.code] ?? 500);
    throw e;
  });
  const path = (c: Context) => confine(c.req.query("path") ?? "");

  app.get("/files", async (c) => {
    return c.json(await box.fs({ op: "list", cwd: ".", path: path(c) }));
  });

  app.get("/files/preview", async (c) => {
    return c.json(await box.fs({ op: "read", cwd: ".", path: path(c), maxBytes: PREVIEW_BYTES }));
  });

  app.get("/files/raw", async (c) => {
    const p = path(c);
    const res = await box.raw(p, c.req.header("range"));
    const name = p.split("/").at(-1) ?? "file";
    const type = c.req.query("download") ? "application/octet-stream" : servedType(name, c.req.query("render") === "1");
    const page = type.startsWith("text/html");
    const headers = new Headers({
      "x-content-type-options": "nosniff",
      // Sandboxed: an opaque origin with no scripts, framed only by the app, so an HTML or SVG file never acts as Cortex. A rendered page may open its links in a new tab, which only a tap does.
      "content-security-policy": `sandbox${page ? " allow-popups allow-popups-to-escape-sandbox" : ""}; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'`,
      "content-type": type,
      "content-disposition": contentDisposition(name, { type: c.req.query("download") ? "attachment" : "inline" }),
      "cache-control": "private, no-store",
    });
    for (const h of ["content-length", "content-range", "accept-ranges"]) {
      const v = res.headers.get(h);
      if (v) headers.set(h, v);
    }
    if (!page) return new Response(res.body, { status: res.status, headers });
    // Its links are rewritten as it passes, so its length is not the file's.
    headers.delete("content-length");
    return outwardLinks(new Response(res.body, { status: res.status, headers }), c.req.url);
  });

  app.get("/files/zip", async (c) => {
    const p = path(c);
    const folder = posix.basename(p);
    const project = o.store.projects().find((x) => projectFolder(x.slug) === p);
    // A project's files include its tasks', which are not in its folder; a task's folder is named by its id.
    const name = project?.name ?? (o.store.task(folder)?.title || folder);
    const zip = await (project ? box.zip(".", o.store.projectFolders(project)) : box.zip(posix.dirname(p), [folder]));
    return c.body(zip, 200, { "content-type": "application/zip", "content-disposition": attachment(`${name}.zip`), "cache-control": "private, no-store" });
  });

  // An upload: the body streams through to the box and is never held here; its bytes are counted as they pass, since a chunked body names no length.
  app.put("/files/raw", async (c) => {
    const exists = Exists.safeParse(c.req.query("exists"));
    if (!exists.success) return c.json({ error: "exists must be refuse, replace or number." }, 400);
    const mb = o.settings.get().uploadMb;
    const max = mb * 1024 ** 2;
    const tooBig = () => c.json({ error: `A file can be at most ${mb} MB (Settings, Limits).` }, 413);
    if (Number(c.req.header("content-length")) > max) return tooBig();
    let size = 0;
    // An empty file arrives as no body.
    const counted = (c.req.raw.body ?? new Blob([]).stream()).pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, out) {
          size += chunk.byteLength;
          if (size > max) out.error(new Error("too big"));
          else out.enqueue(chunk);
        },
      }),
    );
    try {
      return c.json(await lifecycle.uploadFile(c.req.query("path") ?? "", counted, exists.data));
    } catch (e) {
      if (size > max) return tooBig();
      throw e;
    }
  });

  app.post("/files/folder", async (c) => {
    const b = await body(c, Path);
    if (b instanceof Response) return b;
    return c.json(await lifecycle.makeFolder(b.path));
  });

  // A rename is a move within one folder.
  app.post("/files/move", async (c) => {
    const b = await body(c, FromTo);
    if (b instanceof Response) return b;
    return c.json(await lifecycle.moveFile(b.from, b.to));
  });

  app.post("/files/copy", async (c) => {
    const b = await body(c, FromTo);
    if (b instanceof Response) return b;
    return c.json(await lifecycle.copyFile(b.from, b.to));
  });

  app.delete("/files", async (c) => {
    return c.json(await lifecycle.trashFile(c.req.query("path") ?? ""));
  });

  app.get("/trash", async (c) => {
    return c.json(await lifecycle.trashList());
  });

  app.post("/trash/restore", async (c) => {
    const b = await body(c, Id);
    if (b instanceof Response) return b;
    return c.json(await lifecycle.restore(b.id));
  });

  app.post("/trash/empty", async (c) => {
    const b = await body(c, Empty);
    if (b instanceof Response) return b;
    return c.json(await lifecycle.emptyTrash(b.id));
  });

  return app;
}
