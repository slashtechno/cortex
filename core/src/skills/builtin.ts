// Skills that come with Cortex: the user turns each on or off but never edits or deletes it, and a skill of theirs by the same name is used instead.
import { readFileSync } from "node:fs";
import type { BuiltinSkill, SkillInfo } from "@cortex/shared";
import type { Store } from "../store/index.ts";
import { checkSkill, SkillRefused, type SkillFiles } from "../ports/skills.ts";

/** Each one's folder in builtin/, and whether it is on until the user chooses. */
const DEFAULTS: Record<string, boolean> = { "app-design": true, "video-transcripts": true };
const SHIPPED = Object.keys(DEFAULTS).map((name) => checkSkill(readFileSync(new URL(`builtin/${name}/SKILL.md`, import.meta.url), "utf8")));

export type BuiltinSkills = ReturnType<typeof createBuiltinSkills>;

export function createBuiltinSkills(o: { store: Store; files: SkillFiles }) {
  const { store, files } = o;
  const chosen = () => JSON.parse(store.home().builtinSkills) as Record<string, boolean>;

  async function list(): Promise<BuiltinSkill[]> {
    const own = new Set((await files.list()).map((s) => s.name));
    const set = chosen();
    return SHIPPED.map((s) => ({ ...s, enabled: set[s.name] ?? DEFAULTS[s.name]!, replaced: own.has(s.name) }));
  }

  return {
    list,

    /** Writes this version's texts where the box reads them; at start. */
    ship: () => files.ship(Object.fromEntries(SHIPPED.map((s) => [s.name, s.text]))),

    set(name: string, enabled: boolean) {
      if (!Object.hasOwn(DEFAULTS, name)) throw new SkillRefused("No such skill.", 404);
      store.setHome({ builtinSkills: JSON.stringify({ ...chosen(), [name]: enabled }) });
      store.changed("skill", name);
    },

    /** Every skill a task lists: the user's own, and the built-in ones that are on. */
    async forTasks(): Promise<SkillInfo[]> {
      const builtin = (await list()).filter((s) => s.enabled && !s.replaced).map((s) => ({ name: s.name, description: s.description, builtin: true }));
      return [...(await files.list()), ...builtin];
    },
  };
}
