import { join } from "node:path";
import { db } from "../db/client.ts";
import { hashDirectory } from "./hash.ts";
import { ACTIVE_DIR } from "./paths.ts";

export interface SkillListEntry {
  name: string;
  status: string;
  requiredSecrets: string[];
  optionalSecrets: string[];
  hosts: string[];
  proposedAt: string;
  approvedAt: string | null;
  // Approved skills only: whether on-disk content still matches the hash recorded at approval,
  // i.e. whether loadSkill() would load it. A hand-edit leaves `status` unchanged but fails this.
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
      // rowid breaks proposed_at ties (millisecond resolution).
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
