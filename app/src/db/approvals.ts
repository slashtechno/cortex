import { db } from "./client.ts";

export function isCapabilityApproved(sessionId: string, capability: string): boolean {
  const row = db
    .query<{ n: number }, [string, string]>(
      "SELECT COUNT(*) AS n FROM capability_approvals WHERE session_id = ? AND capability = ?"
    )
    .get(sessionId, capability)!;
  return row.n > 0;
}

export function recordCapabilityApproval(sessionId: string, capability: string): void {
  db.query(
    "INSERT OR REPLACE INTO capability_approvals (session_id, capability, approved_at) VALUES (?, ?, ?)"
  ).run(sessionId, capability, new Date().toISOString());
}
