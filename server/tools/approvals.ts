import type { Item } from "../sessions/items.ts";
import { answerAgent } from "../sessions/runs.ts";

/** Answers an approval, whether an agent waits on it or Cortex is to do the thing itself. */
export async function answerApproval(item: Item, allowed: boolean) {
  if (item.type !== "approval" || item.data.answer !== "waiting")
    throw new Error("That was already answered");
  if (answerAgent(item, allowed)) return;
  throw new Error("The agent is no longer waiting for this");
}
