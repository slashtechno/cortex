import { AsyncLocalStorage } from "node:async_hooks";

export interface SkillContext {
  name: string;
  // Every secret the skill declared in REQUIRES.secrets at approval.
  secrets: string[];
}

// Which skill's code is executing, so getSecret() needs no explicit skill name.
export const skillContext = new AsyncLocalStorage<SkillContext>();

export function currentSkill(): SkillContext {
  const ctx = skillContext.getStore();
  if (!ctx) throw new Error("Not running inside a skill's execution context");
  return ctx;
}
