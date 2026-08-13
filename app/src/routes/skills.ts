import { Hono } from "hono";
import { listSkills } from "../skills/list.ts";
import { readSkillFiles } from "../skills/readFiles.ts";
import { approveSkill, rejectSkill } from "../skills/approve.ts";

export const skillsRoutes = new Hono();

skillsRoutes.get("/skills", (c) => c.json(listSkills()));

skillsRoutes.get("/skills/:name/files", async (c) => {
  const name = c.req.param("name");
  const status = c.req.query("status") === "approved" ? "approved" : "proposed";
  try {
    return c.json(await readSkillFiles(name, status));
  } catch {
    return c.notFound();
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

skillsRoutes.post("/skills/:name/reject", async (c) => {
  await rejectSkill(c.req.param("name"));
  return c.json({ rejected: true });
});
