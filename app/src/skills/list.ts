import { db } from "../db/client.ts";

export interface SkillListEntry {
  name: string;
  status: string;
  requiredSecrets: string[];
  proposedAt: string;
  approvedAt: string | null;
}

export interface SkillRejectionEntry {
  name: string;
  reason: string | null;
  rejectedAt: string;
}

// Most-recent-first, capped — an audit trail for context on why a name was
// rejected, not an unbounded log (see schema.sql's skill_rejections).
export function listRejections(limit = 20): SkillRejectionEntry[] {
  const rows = db
    .query<{ name: string; reason: string | null; rejected_at: string }, [number]>(
      "SELECT name, reason, rejected_at FROM skill_rejections ORDER BY rejected_at DESC LIMIT ?"
    )
    .all(limit);
  return rows.map((r) => ({ name: r.name, reason: r.reason, rejectedAt: r.rejected_at }));
}

export function listSkills(): SkillListEntry[] {
  const rows = db
    .query<
      { name: string; status: string; required_secrets: string; proposed_at: string; approved_at: string | null },
      []
    >("SELECT name, status, required_secrets, proposed_at, approved_at FROM skills ORDER BY proposed_at DESC")
    .all();
  return rows.map((r) => ({
    name: r.name,
    status: r.status,
    requiredSecrets: JSON.parse(r.required_secrets),
    proposedAt: r.proposed_at,
    approvedAt: r.approved_at,
  }));
}
