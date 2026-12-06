// Skills as files in one folder that only core writes; the box sees the same folder read-only at /work/skills.
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parse, stringify } from "yaml";
import type { SkillInfo } from "@cortex/shared";
import type { SkillFiles } from "../../ports/skills.ts";

const FRONT = /^---\n([\s\S]*?)\n---\n?/;

export function skillsDir(root: string): SkillFiles {
  return {
    async list() {
      const names = await readdir(root).catch(() => [] as string[]);
      const out: SkillInfo[] = [];
      for (const name of names.sort()) {
        const text = await readFile(join(root, name, "SKILL.md"), "utf8").catch(() => null);
        if (text === null) continue;
        let description = "";
        try {
          const m = FRONT.exec(text);
          const meta = m ? (parse(m[1]!) as Record<string, unknown> | null) : null;
          if (typeof meta?.description === "string") description = meta.description;
        } catch {}
        out.push({ name, description });
      }
      return out;
    },

    async write(s) {
      const dir = join(root, s.name);
      await mkdir(dir, { recursive: true });
      const file = join(dir, "SKILL.md");
      const temp = `${file}.${crypto.randomUUID()}.part`;
      await writeFile(temp, `---\n${stringify({ name: s.name, description: s.description }).trimEnd()}\n---\n\n${s.body.trim()}\n`);
      await rename(temp, file);
      return `skills/${s.name}/SKILL.md`;
    },
  };
}
