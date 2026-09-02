import { Hono } from "hono";
import { validator } from "hono/validator";
import { z } from "zod";
import { listSkills } from "../skills/list.ts";
import { readSkillFiles } from "../skills/readFiles.ts";
import { editPendingSkill } from "../skills/propose.ts";
import {
  approveSkill,
  deletePendingSkill,
  deactivateSkill,
  reactivateSkill,
  editDeactivatedSkill,
  deleteDeactivatedSkill,
  repairSkillIntegrity,
} from "../skills/approve.ts";
import { db } from "../db/client.ts";
import { jsonBody } from "./validate.ts";

const editFilesSchema = z.object({ files: z.record(z.string(), z.string()) });

// Chained (not `x.get(...)` statements) — Hono's RPC client only infers
// types for routes registered in one continuous expression like this.
export const skillsRoutes = new Hono()
  .get("/skills", async (c) => c.json(await listSkills()))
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
  // Edit a skill's files — proposed (before approval) or deactivated (taken off the
  // load path already). Never approved: an approved skill's hash is what the
  // integrity check trusts, so editing it live would need re-approval anyway.
  .put("/skills/:name/files", jsonBody(editFilesSchema), async (c) => {
    const name = c.req.param("name");
    const body = c.req.valid("json");
    const row = db.query<{ status: string }, [string]>("SELECT status FROM skills WHERE name = ?").get(name);
    try {
      if (row?.status === "deactivated") await editDeactivatedSkill(name, body.files);
      else await editPendingSkill(name, body.files);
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
  // Rejects a pending proposal, or permanently deletes a skill already deactivated —
  // an approved skill has to be deactivated first (see deleteDeactivatedSkill).
  .delete("/skills/:name", async (c) => {
    const name = c.req.param("name");
    const row = db.query<{ status: string }, [string]>("SELECT status FROM skills WHERE name = ?").get(name);
    try {
      if (row?.status === "deactivated") await deleteDeactivatedSkill(name);
      else await deletePendingSkill(name);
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
  })
  // Re-approves an approved skill's CURRENT on-disk content in one call — see
  // repairSkillIntegrity's comment for why this exists as its own action instead of asking the
  // user to deactivate, re-save the same files, and reactivate by hand.
  .post("/skills/:name/repair", async (c) => {
    try {
      await repairSkillIntegrity(c.req.param("name"));
      return c.json({ repaired: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });
