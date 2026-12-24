// Skills as files in one folder that only core writes; the box sees the same folder read-only at /work/skills.
import { lstat, mkdir, readdir, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import writeFileAtomic from "write-file-atomic";
import { SKILL_NAME, type SkillDetail, type SkillFile, type SkillInfo } from "@cortex/shared";
import { BUILTIN_DIR, checkSkill, frontmatter, SkillRefused, skillName, type SkillFiles } from "../../ports/skills.ts";

/** Past this many entries a skill's file list stops; the counts still cover everything. */
const SHOWN = 300;
function description(text: string): string {
  try {
    const meta = frontmatter(text) as Record<string, unknown> | null;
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

  /** Puts a folder with these files, by relative path, in place of the one of that name in one step. */
  async function replaceDir(name: string, files: Record<string, string>) {
    const dir = join(root, name);
    // Dot names fail SKILL_NAME, so neither folder is ever listed.
    const tmp = join(root, `.new-${name}-${Date.now()}`);
    const old = join(root, `.old-${name}-${Date.now()}`);
    await mkdir(tmp, { recursive: true });
    try {
      for (const [path, body] of Object.entries(files)) {
        await mkdir(dirname(join(tmp, path)), { recursive: true });
        await writeFileAtomic(join(tmp, path), body);
      }
      const had = await rename(dir, old).then(
        () => true,
        (e) => (isMissing(e) ? false : Promise.reject(e)),
      );
      await rename(tmp, dir);
      if (had) await rm(old, { recursive: true, force: true });
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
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

    install: (name, text, files) => replaceDir(skillName(name), { ...files, "SKILL.md": text }),

    ship: (texts) => replaceDir(BUILTIN_DIR, Object.fromEntries(Object.entries(texts).map(([name, text]) => [`${skillName(name)}/SKILL.md`, text]))),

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
