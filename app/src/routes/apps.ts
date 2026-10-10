import { Hono, type Context } from "hono";
import { reconcileApps } from "../apps/supervisor.ts";
import { describeApps } from "../apps/status.ts";
import { appLogPath, approveApp, deleteApp, getApp, startApp, stopApp, type App } from "../apps/store.ts";
import { getBox } from "../runtime/index.ts";
import { badRequest } from "./validate.ts";

// A button press changes the wanted state, then the box is brought in line before the page reloads.
async function change(c: Context, apply: (id: string) => App | void) {
  try {
    apply(c.req.param("id") ?? "");
  } catch (err) {
    return badRequest(c, err);
  }
  await reconcileApps();
  return c.json({ ok: true });
}

export const appsRoutes = new Hono()
  .get("/apps", async (c) => c.json(await describeApps()))
  .post("/apps/:id/approve", (c) => change(c, approveApp))
  .post("/apps/:id/start", (c) => change(c, startApp))
  .post("/apps/:id/stop", (c) => change(c, stopApp))
  .post("/apps/:id/restart", async (c) => {
    const id = c.req.param("id");
    if (!getApp(id)) return c.notFound();
    await getBox().services.stop(id);
    await reconcileApps();
    return c.json({ ok: true });
  })
  // Rejecting a proposal and deleting an app are the same: the row goes, the files stay in the workspace.
  .delete("/apps/:id", (c) => change(c, deleteApp))
  .get("/apps/:id/log", async (c) => {
    const id = c.req.param("id");
    if (!getApp(id)) return c.notFound();
    return c.json({ text: await getBox().services.log(appLogPath(id), 200) });
  });
