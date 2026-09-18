import { join } from "node:path";
import { db } from "../db/client.ts";
import { hashDirectory } from "./hash.ts";
import { dataPath } from "../config/paths.ts";

const ACTIVE_DIR = dataPath("CORTEX_SKILLS_ACTIVE_DIR", "skills");

export interface SkillListEntry {
  name: string;
  status: string;
  requiredSecrets: string[];
  optionalSecrets: string[];
  hosts: string[];
  proposedAt: string;
  approvedAt: string | null;
  // Only meaningful for status === "approved": whether on-disk content still matches the hash
  // recorded at approval — i.e. whether registry.ts's loadSkill() would actually load this skill
  // right now, not just whether the DB row says "approved". A hand-edit to an approved skill's
  // files (bypassing deactivate → edit → reactivate) fails this without changing `status` at
  // all, so the list page needs its own check, not just a read of the status column.
  integrityOk: boolean | null;
}

export async function listSkills(): Promise<SkillListEntry[]> {
  const rows = db
    .query<
      {
        name: string;
        status: string;
        dir_hash: string;
        required_secrets: string;
        optional_secrets: string;
        hosts: string;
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
      "SELECT name, status, dir_hash, required_secrets, optional_secrets, hosts, proposed_at, approved_at FROM skills ORDER BY proposed_at DESC, rowid DESC"
    )
    .all();
  return Promise.all(
    rows.map(async (r) => ({
      name: r.name,
      status: r.status,
      requiredSecrets: JSON.parse(r.required_secrets),
      optionalSecrets: JSON.parse(r.optional_secrets),
      hosts: JSON.parse(r.hosts),
      proposedAt: r.proposed_at,
      approvedAt: r.approved_at,
      integrityOk:
        r.status === "approved"
          ? await hashDirectory(join(ACTIVE_DIR, r.name)).then(
              (live) => live === r.dir_hash,
              () => false
            )
          : null,
    }))
  );
}
