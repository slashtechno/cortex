// The skills that come with Cortex: folders with a SKILL.md, as skills are everywhere. Agents read them like the
// user's own, in memories/tools.ts, so they work for every agent and nothing is put in a box.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import { type SignedIn, signedIn } from "../auth/guard.ts";
import { changed } from "../changes.ts";
import { getSetting, setSetting } from "../db.ts";
import { body } from "../http.ts";

const all = readdirSync(import.meta.dirname, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map(({ name }) => {
    const text = readFileSync(join(import.meta.dirname, name, "SKILL.md"), "utf8");
    const [, head = "", ...rest] = text.split("---\n");
    return { name, about: head.split("description: ")[1]!.trim(), text: rest.join("---\n").trim() };
  });

const turnedOff = (userId: string) => getSetting<string[]>(userId, "skillsOff") ?? [];

/** With whether the user left each of them on. */
export const listSkills = (userId: string) =>
  all.map((skill) => ({ ...skill, on: !turnedOff(userId).includes(skill.name) }));

export const skills = new Hono<SignedIn>()
  .use(signedIn)
  .get("/skills", (c) => c.json(listSkills(c.var.user.id)))
  .put("/skills/:name", body(z.object({ on: z.boolean() })), (c) => {
    const { id } = c.var.user;
    const name = c.req.param("name");
    const others = turnedOff(id).filter((off) => off !== name);
    setSetting(id, "skillsOff", c.req.valid("json").on ? others : [...others, name]);
    changed(id, "skills");
    return c.json({});
  });
