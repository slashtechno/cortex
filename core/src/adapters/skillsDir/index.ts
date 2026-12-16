// Skills as files in one folder that only core writes; the box sees the same folder read-only at /work/skills.
import { lstat, mkdir, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import writeFileAtomic from "write-file-atomic";
import { parse, stringify } from "yaml";
import { SKILL_NAME, type SkillDetail, type SkillFile, type SkillInfo } from "@cortex/shared";
import { checkSkill, SKILL_FRONT, SkillRefused, skillName, type SkillFiles } from "../../ports/skills.ts";

/** Past this many entries a skill's file list stops; the counts still cover everything. */
const SHOWN = 300;
// Not a skill name, so no task lists what is in it.
const SUGGESTED = ".suggested";

const skillText = (s: SkillInfo & { body: string }) => `---\n${stringify({ name: s.name, description: s.description }).trimEnd()}\n---\n\n${s.body.trim()}\n`;

function description(text: string): string {
  try {
    const m = SKILL_FRONT.exec(text.replace(/\r\n?/g, "\n"));
    const meta = m ? (parse(m[1]!) as Record<string, unknown> | null) : null;
    return typeof meta?.description === "string" ? meta.description : "";
  } catch {
    return "";
  }
}

const isMissing = (e: unknown) => (e as NodeJS.ErrnoException)?.code === "ENOENT";

/** Every file under `dir` without following links; a node_modules folder is one entry. */
async function walk(dir: string, prefix = ""): Promise<SkillFile[]> {
  const out: SkillFile[] = [];
  for (const d of (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = `${prefix}${d.name}`;
    const full = join(dir, d.name);
    if (d.isDirectory()) {
      const inner = await walk(full, `${path}/`);
      if (d.name === "node_modules") out.push({ path: `${path}/`, bytes: inner.reduce((n, f) => n + f.bytes, 0), files: inner.reduce((n, f) => n + (f.files ?? 1), 0) });
      else out.push(...inner);
    } else out.push({ path, bytes: (await lstat(full)).size });
  }
  return out;
}

export function skillsDir(root: string): SkillFiles {
  /** The skill's folder and SKILL.md, only when both are real (not links); null when it does not exist. */
  async function locate(name: string) {
    const dir = join(root, skillName(name));
    const file = join(dir, "SKILL.md");
    const [d, f] = await Promise.all([lstat(dir).catch(() => null), lstat(file).catch(() => null)]);
    if (!d?.isDirectory() || !f?.isFile()) return null;
    return { dir, file, updatedAt: Math.round(f.mtimeMs) };
  }

  async function detail(name: string): Promise<SkillDetail | null> {
    const at = await locate(name);
    if (!at) return null;
    const text = await readFile(at.file, "utf8");
    const all = await walk(at.dir);
    const others = all.filter((f) => f.path !== "SKILL.md");
    return {
      name,
      description: description(text),
      files: all.reduce((n, f) => n + (f.files ?? 1), 0),
      bytes: all.reduce((n, f) => n + f.bytes, 0),
      updatedAt: at.updatedAt,
      text,
      others: others.slice(0, SHOWN),
      more: Math.max(0, others.length - SHOWN),
    };
  }

  async function names(): Promise<string[]> {
    const all = await readdir(root).catch((e) => (isMissing(e) ? ([] as string[]) : Promise.reject(e)));
    return all.filter((n) => SKILL_NAME.test(n)).sort();
  }

  return {
    async list() {
      const out: SkillInfo[] = [];
      for (const name of await names()) {
        const at = await locate(name);
        const text = at && (await readFile(at.file, "utf8").catch(() => null));
        if (typeof text === "string") out.push({ name, description: description(text) });
      }
      return out;
    },

    async suggest(s) {
      const dir = join(root, SUGGESTED);
      await mkdir(dir, { recursive: true });
      await writeFileAtomic(join(dir, `${skillName(s.name)}.md`), skillText(s));
      return `skills/${SUGGESTED}/${s.name}.md`;
    },

    async suggestions() {
      const dir = join(root, SUGGESTED);
      const files = await readdir(dir).catch((e) => (isMissing(e) ? ([] as string[]) : Promise.reject(e)));
      const out = [];
      for (const f of files.sort()) {
        const name = f.replace(/\.md$/, "");
        if (!f.endsWith(".md") || !SKILL_NAME.test(name)) continue;
        const full = join(dir, f);
        const [text, st] = await Promise.all([readFile(full, "utf8"), lstat(full)]);
        out.push({ name, description: description(text), text, replaces: !!(await locate(name)), updatedAt: Math.round(st.mtimeMs) });
      }
      return out;
    },

    async keep(name, seen) {
      const file = join(root, SUGGESTED, `${skillName(name)}.md`);
      const text = await readFile(file, "utf8").catch((e) => Promise.reject(isMissing(e) ? new SkillRefused("No such suggestion.", 404) : e));
      if (text !== seen) throw new SkillRefused("This suggestion changed since it was shown. Read it again.", 409);
      const dir = join(root, skillName(name));
      await mkdir(dir, { recursive: true });
      await writeFileAtomic(join(dir, "SKILL.md"), text);
      await rm(file, { force: true });
    },

    async discard(name) {
      await rm(join(root, SUGGESTED, `${skillName(name)}.md`), { force: true });
    },

    async summaries() {
      const out = [];
      for (const name of await names()) {
        const d = await detail(name).catch(() => null);
        if (d) out.push({ name, description: d.description, files: d.files, bytes: d.bytes, updatedAt: d.updatedAt });
      }
      return out;
    },

    read: (name) => detail(name),

    async create(raw) {
      const s = checkSkill(raw);
      const dir = join(root, s.name);
      await mkdir(root, { recursive: true });
      await mkdir(dir).catch((e) => {
        throw (e as NodeJS.ErrnoException).code === "EEXIST" ? new SkillRefused(`A skill named ${s.name} already exists.`, 409) : e;
      });
      await writeFileAtomic(join(dir, "SKILL.md"), s.text);
      return (await detail(s.name))!;
    },

    async update(name, raw) {
      const at = await locate(name);
      if (!at) throw new SkillRefused("No such skill.", 404);
      const s = checkSkill(raw);
      if (s.name !== name) throw new SkillRefused(`The name must stay ${name}. To rename, create a new skill and remove this one.`);
      await writeFileAtomic(at.file, s.text);
      return (await detail(name))!;
    },

    async remove(name) {
      const dir = join(root, skillName(name));
      if (!(await lstat(dir).catch(() => null))) throw new SkillRefused("No such skill.", 404);
      await rm(dir, { recursive: true, force: true });
    },
  };
}
