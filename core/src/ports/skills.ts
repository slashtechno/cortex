// The skills port: the skill files core writes and the box mounts read-only at /work/skills.
import { parse } from "yaml";
import { SKILL_NAME, SKILL_NAME_RULE, type SkillDetail, type SkillInfo, type SkillSummary } from "@cortex/shared";

export interface SkillFiles {
  /** Every skill's name and description, read from its SKILL.md. */
  list(): Promise<SkillInfo[]>;
  /** Creates or replaces skills/<name>/SKILL.md. Returns the path relative to the workspace root. */
  write(skill: SkillInfo & { body: string }): Promise<string>;
  /** Every skill with its file count, size and last change, for Settings. */
  summaries(): Promise<SkillSummary[]>;
  /** One skill's SKILL.md and other files; null when there is none. */
  read(name: string): Promise<SkillDetail | null>;
  /** A new skill from a whole SKILL.md; its frontmatter names the folder. Refuses an existing name. */
  create(text: string): Promise<SkillDetail>;
  /** Replaces an existing skill's SKILL.md; the name in it must stay the same. `base`: the text the edit started from, refused when the file has changed since. */
  update(name: string, text: string, base?: string): Promise<SkillDetail>;
  /** Deletes the skill's folder and everything in it. */
  remove(name: string): Promise<void>;
}

/** A request the skills folder refuses; `status` is the HTTP answer. */
export class SkillRefused extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

export const SKILL_FRONT = /^---\n([\s\S]*?)\n---\n?/;
export const MAX_SKILL_TEXT = 64_000;
const MAX_DESCRIPTION = 1024;

/** The name or refusal for a folder name a user sent. */
export function skillName(name: string): string {
  if (!SKILL_NAME.test(name)) throw new SkillRefused(`Skill name: ${SKILL_NAME_RULE}.`);
  return name;
}

/** A SKILL.md a user wrote, checked: frontmatter with a valid `name` and a one-line `description`. Returns it with LF line ends. */
export function checkSkill(raw: string): SkillInfo & { text: string } {
  const text = raw.replace(/\r\n?/g, "\n");
  if (text.length > MAX_SKILL_TEXT) throw new SkillRefused(`SKILL.md is over ${MAX_SKILL_TEXT / 1000}k characters.`);
  const m = SKILL_FRONT.exec(text);
  if (!m) throw new SkillRefused("SKILL.md must start with frontmatter between --- lines.");
  let meta: unknown;
  try {
    meta = parse(m[1]!);
  } catch (e) {
    throw new SkillRefused(`The frontmatter is not valid YAML: ${e instanceof Error ? e.message.split("\n")[0] : e}`);
  }
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) throw new SkillRefused("The frontmatter needs name and description.");
  const { name, description } = meta as Record<string, unknown>;
  if (typeof name !== "string") throw new SkillRefused("The frontmatter needs a name.");
  skillName(name);
  if (typeof description !== "string" || !description.trim()) throw new SkillRefused("The frontmatter needs a description.");
  if (description.length > MAX_DESCRIPTION) throw new SkillRefused(`The description is over ${MAX_DESCRIPTION} characters.`);
  return { name, description: description.trim(), text };
}
