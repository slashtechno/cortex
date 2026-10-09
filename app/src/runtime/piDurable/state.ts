// Cortex's own documents in the Pi Durable store: which chat a conversation belongs to, and approvals in flight.
import { defineDoc } from "@earendil-works/pi-durable";

export const ChatDoc = defineDoc<{ sessionId: string }>({
  kind: "cortex.chat",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ sessionId: "" }),
});

export type PendingApproval = { approvalId: string; hash: string; tool: string };
export type GrantedApproval = { hash: string; at: number };

// `pending` waits for the user. `approved` lets exactly one retry of that call through.
export const ApprovalsDoc = defineDoc<{ pending: PendingApproval[]; approved: GrantedApproval[] }>({
  kind: "cortex.approvals",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ pending: [], approved: [] }),
});
