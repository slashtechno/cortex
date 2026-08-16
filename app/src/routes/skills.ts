import { Hono } from "hono";
import { validator } from "hono/validator";
import { z } from "zod";
import { listSkills } from "../skills/list.ts";
import { readSkillFiles } from "../skills/readFiles.ts";
import { editPendingSkill } from "../skills/propose.ts";
import { approveSkill, deletePendingSkill, deactivateSkill, reactivateSkill } from "../skills/approve.ts";
import { jsonBody } from "./validate.ts";

const editFilesSchema = z.object({ files: z.record(z.string(), z.string()) });

// Chained (not `x.get(...)` statements) — Hono's RPC client only infers
// types for routes registered in one continuous expression like this.
export const skillsRoutes = new Hono()
  .get("/skills", (c) => c.json(listSkills()))
  .get(
    "/skills/:name/files",
    validator("query", (value, c) => {
      const status: "approved" | "proposed" = value.status === "approved" ? "approved" : "proposed";
      return { status };
    }),
    async (c) => {
      const name = c.req.param("name");
      const { status } = c.req.valid("query");
      try {
        return c.json(await readSkillFiles(name, status));
      } catch {
        return c.notFound();
      }
    }
  )
  // Edit a pending proposal's files before approving — full replace of the
  // proposed directory (see editPendingSkill's docstring). Proposed-only,
  // enforced inside editPendingSkill itself.
  .put("/skills/:name/files", jsonBody(editFilesSchema), async (c) => {
    const body = c.req.valid("json");
    try {
      await editPendingSkill(c.req.param("name"), body.files);
      return c.json({ edited: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  })
  .post("/skills/:name/approve", async (c) => {
    try {
      await approveSkill(c.req.param("name"));
      return c.json({ approved: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  })
  .delete("/skills/:name", async (c) => {
    try {
      await deletePendingSkill(c.req.param("name"));
      return c.json({ deleted: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  })
  .post("/skills/:name/deactivate", async (c) => {
    try {
      await deactivateSkill(c.req.param("name"));
      return c.json({ deactivated: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  })
  .post("/skills/:name/reactivate", async (c) => {
    try {
      await reactivateSkill(c.req.param("name"));
      return c.json({ reactivated: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });
