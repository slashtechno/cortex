// Questions to the user that stand in a chat. An agent waits for the answer to those about its own commands and edits.
// For those about Cortex's tools nobody waits; see tools/approvals.ts.
import type { ApprovalItem, Deed } from "./items.ts";
import { addItem, listItems, saveAnswer, updateSession } from "./store.ts";

/** Approvals an agent is waiting on. The answer goes straight to it. */
const waiting = new Map<number, (allowed: boolean) => void>();

/** Asks about something the agent waits for. False means no. */
export function askUser(sessionId: string, { input = "", ...deed }: Deed) {
  const id = askForTool(sessionId, { ...deed, detail: input });
  return new Promise<boolean>((resolve) => waiting.set(id, resolve));
}

/** Asks for something the agent does not wait for; see tools/approvals.ts. Gives back its number. */
export function askForTool(sessionId: string, approval: Omit<ApprovalItem["data"], "answer">) {
  const { id } = addItem(sessionId, { type: "approval", data: { ...approval, answer: "waiting" } });
  updateSession(sessionId, { seen: 0 });
  return id;
}

/** Ends the approvals whose agent is no longer there to do what it asked about. */
export function closeApprovals(sessionId: string) {
  for (const item of listItems(sessionId)) {
    if (item.type !== "approval" || item.data.answer !== "waiting") continue;
    if (item.data.action || item.data.site) continue;
    saveAnswer(item, "gone");
    waiting.get(item.id)?.(false);
    waiting.delete(item.id);
  }
}

/** Answers an approval that an agent waits on. False if none does. */
export function answerAgent(item: ApprovalItem, allowed: boolean): boolean {
  const answer = waiting.get(item.id);
  if (!answer) return false;
  waiting.delete(item.id);
  saveAnswer(item, allowed ? "allowed" : "refused");
  answer(allowed);
  return true;
}
