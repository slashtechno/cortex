// The skills port: the skill files core writes and the box mounts read-only at /work/skills.
import { fromMarkdown } from "mdast-util-from-markdown";
import { frontmatterFromMarkdown } from "mdast-util-frontmatter";
import { frontmatter as frontmatterSyntax } from "micromark-extension-frontmatter";
import { posix } from "node:path";
import { parse, stringify } from "yaml";
import { SKILL_NAME, SKILL_NAME_RULE, type SkillDetail, type SkillInfo, type SkillSummary } from "@cortex/shared";

export interface SkillFiles {
  /** Every skill's name and description, read from its SKILL.md. */
  list(): Promise<SkillInfo[]>;
  /** Writes a whole skill folder, SKILL.md and `files` by relative path, replacing any folder of that name in one step. */
  install(name: string, text: string, files: Record<string, string>): Promise<void>;
  /** Replaces the built-in skills' folder with these, each SKILL.md by its name. The other calls never see them. */
  ship(texts: Record<string, string>): Promise<void>;
  /** Every skill with its file count, size and last change, for Settings. */
  summaries(): Promise<SkillSummary[]>;
  /** One skill's SKILL.md and other files; null when there is none. */
  read(name: string): Promise<SkillDetail | null>;
  /** A new skill from a whole SKILL.md; its frontmatter names the folder. Refuses an existing name. */
  create(text: string): Promise<SkillDetail>;
  /** Replaces an existing skill's SKILL.md; the name in it must stay the same. */
  update(name: string, text: string): Promise<SkillDetail>;
  /** Deletes the skill's folder and everything in it. */
  remove(name: string): Promise<void>;
}

/** The built-in skills' folder in the skills folder; a dot name is never a skill's. */
export const BUILTIN_DIR = ".cortex";

/** A request the skills folder refuses; `status` is the HTTP answer. */
export class SkillRefused extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

// Only a YAML fence is recognised; a parser that picks an engine from the fence (gray-matter's ---js) would run a written skill as code.
const YAML_FRONT = { extensions: [frontmatterSyntax(["yaml"])], mdastExtensions: [frontmatterFromMarkdown(["yaml"])] };

/** A SKILL.md's frontmatter, parsed as YAML data, or null when it has none; a byte order mark before it is ignored. Throws on invalid YAML. */
export function frontmatter(text: string): unknown {
  const first = fromMarkdown(text.startsWith("\uFEFF") ? text.slice(1) : text, YAML_FRONT).children[0];
  return first?.type === "yaml" ? (parse(first.value) ?? {}) : null;
}
export const MAX_SKILL_TEXT = 64_000;
/** Files beside SKILL.md that one skill_write call may carry; only the agent meets it, and the refusal says so. */
export const MAX_SKILL_FILES = 20;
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
  let meta: unknown;
  try {
    meta = frontmatter(text);
  } catch (e) {
    throw new SkillRefused(`The frontmatter is not valid YAML: ${e instanceof Error ? e.message.split("\n")[0] : e}`);
  }
  if (meta === null) throw new SkillRefused("SKILL.md must start with frontmatter between --- lines.");
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) throw new SkillRefused("The frontmatter needs name and description.");
  const { name, description } = meta as Record<string, unknown>;
  if (typeof name !== "string") throw new SkillRefused("The frontmatter needs a name.");
  skillName(name);
  if (typeof description !== "string" || !description.trim()) throw new SkillRefused("The frontmatter needs a description.");
  if (description.length > MAX_DESCRIPTION) throw new SkillRefused(`The description is over ${MAX_DESCRIPTION} characters.`);
  return { name, description: description.trim(), text };
}

/** A SKILL.md from its parts. */
export const skillText = (s: SkillInfo & { body: string }) => `---\n${stringify({ name: s.name, description: s.description }).trimEnd()}\n---\n\n${s.body.trim()}\n`;

/** Other files for a skill, checked: relative paths inside its folder, never SKILL.md, within the count and size. */
export function checkSkillFiles(files: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  const entries = Object.entries(files);
  if (entries.length > MAX_SKILL_FILES) throw new SkillRefused(`A skill carries at most ${MAX_SKILL_FILES} other files.`);
  for (const [raw, text] of entries) {
    const path = posix.normalize(raw.replace(/\\/g, "/"));
    if (!path || path === "." || posix.isAbsolute(path) || path.split("/").includes("..")) throw new SkillRefused(`${raw}: give a path inside the skill's folder, such as scripts/run.sh.`);
    if (path.toLowerCase() === "skill.md") throw new SkillRefused("SKILL.md comes from description and body, not files.");
    if (text.length > MAX_SKILL_TEXT) throw new SkillRefused(`${path} is over ${MAX_SKILL_TEXT / 1000}k characters.`);
    out[path] = text;
  }
  return out;
}
