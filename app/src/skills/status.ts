import { db } from "../db/client.ts";

export type SkillStatus = "proposed" | "approved" | "deactivated";

const STATUS_PHRASE: Record<SkillStatus, string> = {
  proposed: "a pending proposal",
  approved: "approved",
  deactivated: "deactivated",
};

export function getSkillStatus(name: string): string | null {
  return db.query<{ status: string }, [string]>("SELECT status FROM skills WHERE name = ?").get(name)?.status ?? null;
}

export function requireSkillStatus(name: string, status: SkillStatus): void {
  if (getSkillStatus(name) !== status) throw new Error(`Skill "${name}" is not ${STATUS_PHRASE[status]}`);
}
