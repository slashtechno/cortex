import { posix } from "node:path";
import { Readable } from "node:stream";
import { Hono } from "hono";
import mime from "mime-types";
import { z } from "zod";
import { type SignedIn, signedIn } from "../auth/guard.ts";
import { changed } from "../changes.ts";
import { getSetting } from "../db.ts";
import { body } from "../http.ts";
import { defaults } from "../sessions/api.ts";
import { closeOpenOf, stopSessionsOf } from "../sessions/runs.ts";
import { forgetConversation, forgetSnapshots, listSessions } from "../sessions/store.ts";
import * as files from "./files.ts";
import { changeGit, getGit } from "./git.ts";
import { createPushKey, pushKey, removeKey, signingKey, useOwnKey } from "./keys.ts";
import { checkTarget, currentPouch, openBox, usePouch } from "./live.ts";
import * as pouch from "./pouch.ts";
import { cleanUp } from "./scripts.ts";
import {
  choicesOf,
  forgetBox,
  knownBoxes,
  moveSessions,
  pauseSchedulesOf,
  recognize,
  saveChoices,
  setAside,
} from "./store.ts";
import { openTerminal } from "./terminal.ts";
import { readVariables, saveVariables } from "./variables.ts";

const boxName = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,30}[a-z0-9]$/, "Use 2 to 32 lowercase letters, digits and dashes");

export const boxes = new Hono<SignedIn>()
  .use(signedIn)
  .get("/boxes/:box/terminal", openTerminal)

  // ---- the pouch server ----
  .get("/pouch", async (c) => {
    const saved = getSetting<pouch.Pouch>(c.var.user.id, "pouch");
    return c.json({ url: saved?.url ?? null, suggested: process.env.CORTEX_POUCH_URL ?? "" });
  })
  .post(
    "/pouch/start",
    body(z.object({ url: z.url("Enter an address, such as https://pouch.example.com") })),
    async (c) => {
      const url = c.req.valid("json").url.replace(/\/+$/, "");
      const login = await pouch.startLogin(url).catch((error) => {
        if (error instanceof pouch.PouchError) throw error;
        throw new Error(`Cortex cannot reach a pouch server at ${url}`);
      });
      return c.json({ server: url, ...login });
    },
  )
  .post("/pouch/finish", body(z.object({ url: z.url(), secret: z.string() })), async (c) => {
    const { url, secret } = c.req.valid("json");
    const { approved, token } = await pouch.finishLogin(url, secret);
    if (approved) {
      // On another server they would go on with nobody watching.
      if (getSetting<pouch.Pouch>(c.var.user.id, "pouch")?.url !== url) await stopSessionsOf(c.var.user.id);
      await usePouch(c.var.user.id, { url, token });
      changed(c.var.user.id, "boxes");
    }
    return c.json({ approved });
  })

  // ---- git in every box ----
  .get("/git", (c) => c.json(getGit(c.var.user.id)))
  .put(
    "/git",
    body(
      z.object({
        sign: z.enum(["no", "push", "own"]),
        name: z.string().trim(),
        email: z.union([z.literal(""), z.email("Enter an email address")]),
      }),
    ),
    (c) => {
      const git = c.req.valid("json");
      const { id } = c.var.user;
      if (git.sign === "own" && !signingKey(id)) return c.json({ error: "Add the signing key" }, 400);
      if (git.sign === "push" && !pushKey(id)) return c.json({ error: "Add a push key first" }, 400);
      changeGit(id, git);
      return c.json({});
    },
  )
  .put(
    "/git/keys/:use",
    body(z.object({ secret: z.string().trim().min(1, "Paste the key"), passphrase: z.string() })),
    async (c) => {
      const { secret, passphrase } = c.req.valid("json");
      const use = c.req.param("use") === "sign" ? "sign" : "push";
      await useOwnKey(c.var.user.id, use, `${secret}\n`, passphrase);
      if (use === "sign") changeGit(c.var.user.id, { sign: "own" });
      return c.json({});
    },
  )
  .get("/git/keys/:use", (c) => {
    const { id } = c.var.user;
    const key = c.req.param("use") === "sign" ? signingKey(id) : pushKey(id);
    if (!key) return c.json({ error: "There is no such key" }, 404);
    return c.body(key.secret, 200, { "content-disposition": 'attachment; filename="cortex-key"' });
  })
  .delete("/git/keys/:use", (c) => {
    const { id } = c.var.user;
    const use = c.req.param("use") === "sign" ? "sign" : "push";
    removeKey(id, use);
    if (getGit(id).sign === (use === "sign" ? "own" : "push")) changeGit(id, { sign: "no" });
    return c.json({});
  })
  .post("/git/keys/push/new", (c) => {
    createPushKey(c.var.user.id);
    return c.json({});
  })

  // ---- boxes ----
  .get("/boxes", async (c) => {
    const { id } = c.var.user;
    const boxes = await pouch.listBoxes(currentPouch(id));
    const known = new Set(knownBoxes(id));
    for (const { name, ssh_host_key } of boxes) if (known.has(name)) recognize(id, name, ssh_host_key);
    return c.json(boxes);
  })
  /** Boxes that Cortex still keeps something of, but this pouch server does not have. */
  .get("/gone-boxes", async (c) => {
    const { id } = c.var.user;
    const there = new Set((await pouch.listBoxes(currentPouch(id))).map(({ name }) => name));
    return c.json(knownBoxes(id).filter((name) => !there.has(name)));
  })
  .post("/boxes", body(z.object({ name: boxName })), async (c) => {
    const { name } = c.req.valid("json");
    await pouch.createBox(currentPouch(c.var.user.id), name);
    setAside(c.var.user.id, name); // what is left of an earlier one
    return c.json({});
  })
  .delete("/boxes/:box", async (c) => {
    const { id } = c.var.user;
    const box = c.req.param("box");
    await stopSessionsOf(id, box);
    await pouch.deleteBox(currentPouch(id), box).catch((error) => {
      if (!(error instanceof pouch.PouchError && error.status === 404)) throw error; // 404: it is gone already
    });
    forgetBox(id, box);
    return c.json({});
  })
  .post("/boxes/:box/move-sessions", body(z.object({ to: z.string() })), async (c) => {
    const { id } = c.var.user;
    const box = c.req.param("box");
    const { to } = c.req.valid("json");
    const boxes = await checkTarget(id, box, to);
    await stopSessionsOf(id, box);
    moveSessions(id, box, to);
    if (!boxes.some(({ name }) => name === box)) forgetBox(id, box); // only its settings were left
    return c.json({});
  })
  .get("/boxes/:box/choices", (c) => c.json(choicesOf(c.var.user.id, c.req.param("box"))))
  .put(
    "/boxes/:box/choices",
    body(
      z.object({
        git: z.boolean(),
        memories: z.boolean(),
        others: z.enum(["off", "ask", "allow"]),
        without: z.array(z.string()),
        quiet: z.number().int().positive(),
        start: defaults,
      }),
    ),
    (c) => {
      saveChoices(c.var.user.id, c.req.param("box"), c.req.valid("json"));
      return c.json({});
    },
  )
  .post("/boxes/:box/:action{start|stop|restart}", async (c) => {
    const action = c.req.param("action") as "start" | "stop" | "restart";
    if (action === "stop") await stopSessionsOf(c.var.user.id, c.req.param("box"));
    await pouch.setBox(currentPouch(c.var.user.id), c.req.param("box"), action);
    changed(c.var.user.id, "boxes");
    return c.json({});
  })

  .post("/boxes/:box/clean", async (c) => {
    await leaveBox(c.var.user.id, c.req.param("box"));
    return c.json({});
  })

  .get("/boxes/:box/variables", async (c) => {
    const box = await openBox(c.var.user.id, c.req.param("box"));
    return c.json({ text: await readVariables(box) });
  })
  .put("/boxes/:box/variables", body(z.object({ text: z.string() })), async (c) => {
    const box = await openBox(c.var.user.id, c.req.param("box"));
    await saveVariables(box, c.req.valid("json").text);
    await closeOpenOf(c.var.user.id, box.name);
    return c.json({});
  })

  // ---- files ----
  .get("/boxes/:box/files", async (c) => {
    const box = await openBox(c.var.user.id, c.req.param("box"));
    const path = files.fullPath(c.req.query("path") ?? "~");
    return c.json({ path, entries: await files.listFolder(box, path) });
  })
  .get("/boxes/:box/find", async (c) => {
    const box = await openBox(c.var.user.id, c.req.param("box"));
    return c.json(
      await files.findFiles(box, files.fullPath(c.req.query("folder") ?? "~"), c.req.query("words") ?? ""),
    );
  })
  .get("/boxes/:box/file", async (c) => {
    const box = await openBox(c.var.user.id, c.req.param("box"));
    const path = files.fullPath(c.req.query("path") ?? "");
    const { size, modified } = await files.fileStats(box, path);
    const disposition = c.req.query("download") === undefined ? "inline" : "attachment";
    // A page from a box must not act as Cortex. Its scripts run only inside Cortex's own page: in a tab, it could pose
    // as Cortex and ask for a password. They can still send out what the page holds, because no rule here stops WebRTC.
    const scripts = c.req.header("sec-fetch-dest") === "iframe" ? " allow-scripts" : "";
    return c.body(Readable.toWeb(await files.readFile(box, path)) as ReadableStream, 200, {
      "content-type": mime.contentType(posix.basename(path)) || "application/octet-stream",
      "content-length": String(size),
      "x-modified": String(modified),
      "content-disposition": `${disposition}; filename*=UTF-8''${encodeURIComponent(posix.basename(path))}`,
      "content-security-policy": `sandbox${scripts}; default-src 'none'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:; style-src 'unsafe-inline'`,
      "x-content-type-options": "nosniff",
    });
  })
  .put("/boxes/:box/file", async (c) => {
    const box = await openBox(c.var.user.id, c.req.param("box"));
    const path = files.fullPath(c.req.query("path") ?? "");
    if (c.req.query("new") !== undefined) await files.mustBeFree(box, path);
    // Given when the file was opened before: the agent may have changed it since.
    const opened = c.req.query("opened");
    if (opened && opened !== String((await files.fileStats(box, path)).modified))
      return c.json({ error: "This file changed after you opened it" }, 409);
    await files.writeFile(box, path, Buffer.from(await c.req.arrayBuffer()));
    return c.json({ path, modified: (await files.fileStats(box, path)).modified });
  })
  .post("/boxes/:box/folder", body(z.object({ path: z.string().min(1) })), async (c) => {
    const box = await openBox(c.var.user.id, c.req.param("box"));
    await files.makeFolder(box, files.fullPath(c.req.valid("json").path));
    return c.json({});
  })
  .post("/boxes/:box/move", body(z.object({ from: z.string().min(1), to: z.string().min(1) })), async (c) => {
    const box = await openBox(c.var.user.id, c.req.param("box"));
    const { from, to } = c.req.valid("json");
    await files.movePath(box, files.fullPath(from), files.fullPath(to));
    return c.json({});
  })
  .delete("/boxes/:box/file", async (c) => {
    const box = await openBox(c.var.user.id, c.req.param("box"));
    await files.deletePath(box, files.fullPath(c.req.query("path") || "/nothing-was-named"));
    return c.json({});
  })

  // ---- web apps running in a box ----
  .get("/boxes/:box/ports", async (c) => {
    const box = await openBox(c.var.user.id, c.req.param("box"));
    const { out } = await box.run("ss -Hltnp");
    const ports = out
      .split("\n")
      .map((line) => ({ port: Number(/:(\d+)\s/.exec(line)?.[1]), program: /"([^"]+)"/.exec(line)?.[1] }))
      // Programs without a name belong to the system or are this connection's own way back to Cortex.
      .filter((found) => found.port && found.program);
    return c.json([...new Map(ports.map((found) => [found.port, found])).values()]);
  })
  .post(
    "/boxes/:box/apps",
    body(z.object({ port: z.number().int().min(1).max(65535), visibility: z.enum(["private", "public"]) })),
    async (c) => {
      const server = currentPouch(c.var.user.id);
      const { port, visibility } = c.req.valid("json");
      const { app_domain } = await pouch.getInfo(server);
      const hostname = `${c.req.param("box")}-${port}.${app_domain}`;
      const app = await pouch.exposeApp(server, hostname, c.req.param("box"), port, visibility);
      changed(c.var.user.id, "boxes");
      return c.json(app);
    },
  )
  .delete("/apps/:hostname", async (c) => {
    await pouch.unexposeApp(currentPouch(c.var.user.id), c.req.param("hostname"));
    changed(c.var.user.id, "boxes");
    return c.json({});
  });

/** Takes Cortex out of a box. Its sessions go to the archive, where their chats can still be read. */
async function leaveBox(userId: string, name: string) {
  const box = await openBox(userId, name);
  const sessions = listSessions(userId).filter((session) => session.box === name);
  await stopSessionsOf(userId, name);
  pauseSchedulesOf(userId, name);
  for (const { id } of sessions) {
    forgetSnapshots(id);
    forgetConversation(id, { archived: 1, seen: 1 });
  }
  const { code, err } = await box.run(cleanUp);
  box.close();
  if (code !== 0) throw new Error(err.trim() || "Not everything could be removed. Try again.");
}
