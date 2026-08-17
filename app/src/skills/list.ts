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
      // proposed_at has millisecond resolution -- two proposals landing in the same millisecond
      // would tie under it alone, leaving SQLite's tie-break unspecified. rowid removes the
      // timing dependence (skills isn't a WITHOUT ROWID table); it won't move on an existing
      // skill's re-proposal (ON CONFLICT DO UPDATE keeps the original rowid), an acceptable,
      // deterministic imperfection versus depending on clock resolution.
      "SELECT name, status, required_secrets, optional_secrets, proposed_at, approved_at FROM skills ORDER BY proposed_at DESC, rowid DESC"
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
