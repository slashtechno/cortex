import type { Session } from "@cortex/shared";
import { isAwaitingApproval } from "./sessionStatus.ts";

export type SessionSummary = Pick<Session, "id" | "title" | "status" | "updatedAt" | "jobId">;

export type SessionListRow =
  | { kind: "group"; jobId: string; title: string; sessions: SessionSummary[] }
  | { kind: "session"; s: SessionSummary };

export const rowNeedsDecision = (row: SessionListRow): boolean =>
  row.kind === "group" ? row.sessions.some((s) => isAwaitingApproval(s.status)) : isAwaitingApproval(row.s.status);

/**
 * Rows for the chat list. `sessions` arrive in recency order; a job's runs form one group placed
 * at its most recent run, and a job with a single run stays a plain row. Rows waiting on an
 * approval move to the top; each half keeps its recency order.
 */
export function groupSessions(sessions: SessionSummary[], jobNames: Map<string, string>): SessionListRow[] {
  const byJob = new Map<string, SessionSummary[]>();
  for (const s of sessions) {
    if (s.jobId) byJob.set(s.jobId, [...(byJob.get(s.jobId) ?? []), s]);
  }
  const rows: SessionListRow[] = [];
  const emitted = new Set<string>();
  for (const s of sessions) {
    const group = s.jobId ? byJob.get(s.jobId)! : undefined;
    if (!s.jobId || !group || group.length === 1) {
      rows.push({ kind: "session", s });
    } else if (!emitted.has(s.jobId)) {
      emitted.add(s.jobId);
      rows.push({ kind: "group", jobId: s.jobId, title: jobNames.get(s.jobId) ?? group[0].title ?? "Scheduled job", sessions: group });
    }
  }
  return [...rows.filter(rowNeedsDecision), ...rows.filter((r) => !rowNeedsDecision(r))];
}
