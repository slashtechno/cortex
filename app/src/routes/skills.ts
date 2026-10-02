import { Hono } from "hono";
import { validator } from "hono/validator";
import { z } from "zod";
import { listSkills } from "../skills/list.ts";
import { readSkillFiles } from "../skills/readFiles.ts";
import { editPendingSkill } from "../skills/propose.ts";
import { extractDeclaredHosts, scanForRedFlags } from "../skills/staticRedFlags.ts";
import {
  approveSkill,
  deletePendingSkill,
  deactivateSkill,
  reactivateSkill,
  editDeactivatedSkill,
  deleteDeactivatedSkill,
  repairSkillIntegrity,
} from "../skills/approve.ts";
import { getSkillStatus } from "../skills/status.ts";
import { jsonBody, badRequest } from "./validate.ts";

const editFilesSchema = z.object({ files: z.record(z.string(), z.string()) });

// Anything other than "approved" reads the proposed copy.
const statusQuery = validator("query", (value) => {
  const status: "approved" | "proposed" = value.status === "approved" ? "approved" : "proposed";
  return { status };
});

export const skillsRoutes = new Hono()
  .get("/skills", async (c) => c.json(await listSkills()))
  .get("/skills/:name/files", statusQuery, async (c) => {
    try {
      return c.json(await readSkillFiles(c.req.param("name"), c.req.valid("query").status));
    } catch {
      return c.notFound();
    }
  })
  // Review-card data: declared hosts and static red flags, scanned over .ts/.tsx source only
  // (example URLs in SKILL.md would make the scan noisy).
  .get("/skills/:name/review", statusQuery, async (c) => {
    try {
      const files = await readSkillFiles(c.req.param("name"), c.req.valid("query").status);
      const source = Object.entries(files)
        .filter(([path]) => path.endsWith(".ts") || path.endsWith(".tsx"))
        .map(([, content]) => content)
        .join("\n");
      const hosts = extractDeclaredHosts(source);
      return c.json({ hosts, redFlags: scanForRedFlags(source, hosts) });
    } catch {
      return c.notFound();
    }
  })
  // Edits a proposed or deactivated skill. Never an approved one: its hash is what the integrity
  // check trusts, so a live edit would need re-approval anyway.
  .put("/skills/:name/files", jsonBody(editFilesSchema), async (c) => {
    const name = c.req.param("name");
    const body = c.req.valid("json");
    try {
      if (getSkillStatus(name) === "deactivated") await editDeactivatedSkill(name, body.files);
      else await editPendingSkill(name, body.files);
      return c.json({ edited: true });
    } catch (err) {
      return badRequest(c, err);
    }
  })
  .post("/skills/:name/approve", async (c) => {
    try {
      await approveSkill(c.req.param("name"));
      return c.json({ approved: true });
    } catch (err) {
      return badRequest(c, err);
    }
  })
  // Rejects a pending proposal or permanently deletes a deactivated skill. An approved skill must be deactivated first.
  .delete("/skills/:name", async (c) => {
    const name = c.req.param("name");
    try {
      if (getSkillStatus(name) === "deactivated") await deleteDeactivatedSkill(name);
      else await deletePendingSkill(name);
      return c.json({ deleted: true });
    } catch (err) {
      return badRequest(c, err);
    }
  })
  .post("/skills/:name/deactivate", async (c) => {
    try {
      await deactivateSkill(c.req.param("name"));
      return c.json({ deactivated: true });
    } catch (err) {
      return badRequest(c, err);
    }
  })
  .post("/skills/:name/reactivate", async (c) => {
    try {
      await reactivateSkill(c.req.param("name"));
      return c.json({ reactivated: true });
    } catch (err) {
      return badRequest(c, err);
    }
  })
  // Re-approves an approved skill's current on-disk content in one call.
  .post("/skills/:name/repair", async (c) => {
    try {
      await repairSkillIntegrity(c.req.param("name"));
      return c.json({ repaired: true });
    } catch (err) {
      return badRequest(c, err);
    }
  });
