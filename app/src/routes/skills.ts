import { posix } from "node:path";
import { Hono } from "hono";
import { parse as parseYaml } from "yaml";
import type { SkillInfo } from "@cortex/shared";
import { getBox } from "../runtime/index.ts";
import { skillsDir } from "../workspace/layout.ts";

// The YAML block between the opening and closing --- lines, or null when absent or not valid YAML.
function frontMatter(markdown: string): Record<string, unknown> | null {
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)?.[1];
  if (block === undefined) return null;
  try {
    const parsed = parseYaml(block);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// "description:" from a SKILL.md front matter, or the first prose line.
export function describe(markdown: string): string {
  const fromFront = frontMatter(markdown)?.description;
  if (typeof fromFront === "string" && fromFront.trim()) return fromFront.trim();
  return (
    markdown
      .split("\n")
      .map((l) => l.replace(/^#+\s*/, "").trim())
      .find((l) => l && l !== "---") ?? ""
  );
}

// The skills in the workspace, read-only. The agent writes them; the Files editor in Settings changes them by hand.
export const skillsRoutes = new Hono().get("/skills", async (c) => {
  const fs = getBox().fs(skillsDir());
  const dirs = await fs.listDir(".").catch(() => []);
  const skills: SkillInfo[] = [];
  for (const d of dirs.filter((e) => e.kind === "directory")) {
    const text = await fs.readTextFile(posix.join(d.name, "SKILL.md")).catch(() => null);
    if (text !== null) skills.push({ name: d.name, description: describe(text).slice(0, 300), path: posix.join(skillsDir(), d.name) });
  }
  return c.json(skills.sort((a, b) => a.name.localeCompare(b.name)));
});
