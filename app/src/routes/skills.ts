import { Hono } from "hono";
import { listSkills, listRejections } from "../skills/list.ts";
import { readSkillFiles } from "../skills/readFiles.ts";
import { editPendingSkill } from "../skills/propose.ts";
import {
  approveSkill,
  rejectSkill,
  deletePendingSkill,
  deactivateSkill,
  reactivateSkill,
} from "../skills/approve.ts";

export const skillsRoutes = new Hono();

skillsRoutes.get("/skills", (c) => c.json(listSkills()));

skillsRoutes.get("/skills/rejected", (c) => c.json(listRejections()));

skillsRoutes.get("/skills/:name/files", async (c) => {
  const name = c.req.param("name");
  const status = c.req.query("status") === "approved" ? "approved" : "proposed";
  try {
    return c.json(await readSkillFiles(name, status));
  } catch {
    return c.notFound();
  }
});

// Edit a pending proposal's files before approving — full replace of the
// proposed directory (see editPendingSkill's docstring). Proposed-only,
// enforced inside editPendingSkill itself.
skillsRoutes.put("/skills/:name/files", async (c) => {
  const body = await c.req.json<{ files: Record<string, string> }>();
  try {
    await editPendingSkill(c.req.param("name"), body.files);
    return c.json({ edited: true });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

skillsRoutes.post("/skills/:name/approve", async (c) => {
  try {
    await approveSkill(c.req.param("name"));
    return c.json({ approved: true });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

// Reject WITH a reason, kept in the skill_rejections audit trail — see
// deletePendingSkill below for the silent, no-history alternative.
skillsRoutes.post("/skills/:name/reject", async (c) => {
  const body = await c.req.json<{ reason?: string }>().catch(() => ({}));
  await rejectSkill(c.req.param("name"), body.reason);
  return c.json({ rejected: true });
});

skillsRoutes.delete("/skills/:name", async (c) => {
  try {
    await deletePendingSkill(c.req.param("name"));
    return c.json({ deleted: true });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

skillsRoutes.post("/skills/:name/deactivate", async (c) => {
  try {
    await deactivateSkill(c.req.param("name"));
    return c.json({ deactivated: true });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

skillsRoutes.post("/skills/:name/reactivate", async (c) => {
  try {
    await reactivateSkill(c.req.param("name"));
    return c.json({ reactivated: true });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});
