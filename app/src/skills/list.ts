import { db } from "../db/client.ts";

export interface SkillListEntry {
  name: string;
  status: string;
  requiredSecrets: string[];
  optionalSecrets: string[];
  proposedAt: string;
  approvedAt: string | null;
}

export function listSkills(): SkillListEntry[] {
  const rows = db
    .query<
      {
        name: string;
        status: string;
        required_secrets: string;
        optional_secrets: string;
        proposed_at: string;
        approved_at: string | null;
      },
      []
    >(
      "SELECT name, status, required_secrets, optional_secrets, proposed_at, approved_at FROM skills ORDER BY proposed_at DESC"
    )
    .all();
  return rows.map((r) => ({
    name: r.name,
    status: r.status,
    requiredSecrets: JSON.parse(r.required_secrets),
    optionalSecrets: JSON.parse(r.optional_secrets),
    proposedAt: r.proposed_at,
    approvedAt: r.approved_at,
  }));
}
