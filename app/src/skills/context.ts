import { AsyncLocalStorage } from "node:async_hooks";

export interface SkillContext {
  name: string;
  requiredSecrets: string[];
}

// Tracks which skill's code is currently executing, without every skill tool
// needing to pass its own name explicitly — the calling skill is resolved
// from this context, same shape as the old Python system's contextvar
// approach (get_skill_guidance et al).
export const skillContext = new AsyncLocalStorage<SkillContext>();

export function currentSkill(): SkillContext {
  const ctx = skillContext.getStore();
  if (!ctx) throw new Error("Not running inside a skill's execution context");
  return ctx;
}
