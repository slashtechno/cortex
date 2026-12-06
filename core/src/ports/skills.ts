// The skills port: the skill files core writes and the box mounts read-only at /work/skills.
import type { SkillInfo } from "@cortex/shared";

export interface SkillFiles {
  /** Every skill's name and description, read from its SKILL.md. */
  list(): Promise<SkillInfo[]>;
  /** Creates or replaces skills/<name>/SKILL.md. Returns the path relative to the workspace root. */
  write(skill: SkillInfo & { body: string }): Promise<string>;
}
