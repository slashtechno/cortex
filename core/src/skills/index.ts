// Skill suggestions: what skill_write saves as a row, listed for the user, kept into the skills folder or deleted.
import type { SkillSuggestion } from "@cortex/shared";
import type { Store } from "../store/index.ts";
import { checkSkill, checkSkillFiles, SkillRefused, skillName, skillText, type SkillFiles } from "../ports/skills.ts";

export type SkillSuggestions = ReturnType<typeof createSkillSuggestions>;

export function createSkillSuggestions(o: { store: Store; files: SkillFiles }) {
  const { store, files } = o;
  return {
    /** Saves a suggestion no task lists until the user keeps it; a newer one of the same name replaces it. */
    suggest(s: { name: string; description: string; body: string; files?: Record<string, string> }, sourceTaskId: string | null) {
      const text = skillText({ name: skillName(s.name), description: s.description, body: s.body });
      checkSkill(text);
      store.suggestSkill({ name: s.name, text, files: checkSkillFiles(s.files ?? {}), sourceTaskId });
    },

    async list(): Promise<SkillSuggestion[]> {
      const kept = new Set((await files.list()).map((s) => s.name));
      return store.skillSuggestions().map((r) => ({
        name: r.name,
        description: checkSkill(r.text).description,
        text: r.text,
        files: r.files,
        replaces: kept.has(r.name),
        updatedAt: r.createdAt,
      }));
    },

    /** Installs the suggestion the user read: `seen` must match it, so a newer one of the same name is refused. */
    async keep(name: string, seen: { text: string; files: Record<string, string> }) {
      const r = store.skillSuggestion(name);
      if (!r) throw new SkillRefused("No such suggestion.", 404);
      if (r.text !== seen.text || JSON.stringify(r.files) !== JSON.stringify(seen.files)) throw new SkillRefused("This suggestion changed since it was shown. Read it again.", 409);
      await files.install(name, r.text, r.files);
      store.deleteSkillSuggestion(name);
    },

    discard(name: string) {
      if (!store.deleteSkillSuggestion(name)) throw new SkillRefused("No such suggestion.", 404);
    },
  };
}
