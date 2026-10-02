import type { SessionStatus } from "@cortex/shared";

/** Settings, compaction and edits are only allowed between runs. */
export function isEditableStatus(status: SessionStatus | string | undefined): boolean {
  return status === "IDLE" || status === "FINISHED";
}

export function isAwaitingApproval(status: SessionStatus | string | undefined): boolean {
  return status === "WAITING_FOR_CONFIRMATION";
}
