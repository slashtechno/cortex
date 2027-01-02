// Approvals and questions, which stand in a chat. An agent waits for the answer to those about its own commands and edits,
// and to what it wants to know. For approvals about Cortex's tools nobody waits; see tools/approvals.ts.
import { z } from "zod";
import type { ApprovalItem, Ask, Field, Form, Item, Values } from "./items.ts";
import { addItem, getItem, listItems, saveAnswer, saveItem, updateSession } from "./store.ts";

/** What an agent is waiting on. The answer goes straight to it. */
const approvals = new Map<number, (allowed: boolean) => void>();
const questions = new Map<number, (values: Values | null) => void>();

/** Asks to be allowed something the agent waits for. False means no. */
export function askUser(sessionId: string, { input = "", ...deed }: Ask) {
  const id = askForTool(sessionId, { ...deed, detail: input });
  return new Promise<boolean>((resolve) => approvals.set(id, resolve));
}

/** Asks for something the agent does not wait for; see tools/approvals.ts. Gives back its number. */
export function askForTool(sessionId: string, approval: Omit<ApprovalItem["data"], "answer">) {
  const { id } = addItem(sessionId, { type: "approval", data: { ...approval, answer: "waiting" } });
  updateSession(sessionId, { seen: 0 });
  return id;
}

/** Asks what the agent wants to know. Null means that the user skipped it, or that the agent no longer waits. */
export function askQuestion(sessionId: string, form: Form, signal?: AbortSignal) {
  const item = addItem(sessionId, { type: "question", data: { ...form, answer: "waiting" } });
  updateSession(sessionId, { seen: 0 });
  signal?.addEventListener("abort", () => endAsking(item));
  return new Promise<Values | null>((resolve) => questions.set(item.id, resolve));
}

/** Ends what an agent asked that is no longer there to hear the answer. */
export function closeAsked(sessionId: string) {
  for (const item of listItems(sessionId)) endAsking(item);
}

function endAsking(item: Item) {
  if (item.type === "question") {
    questions.get(item.id)?.(null);
    questions.delete(item.id);
    if (item.data.answer === "waiting") saveItem({ ...item, data: { ...item.data, answer: "gone" } });
  }
  if (item.type !== "approval" || item.data.answer !== "waiting") return;
  if (item.data.action || item.data.site) return;
  saveAnswer(item, "gone");
  approvals.get(item.id)?.(false);
  approvals.delete(item.id);
}

/** Answers an approval that an agent waits on. False if none does. */
export function answerAgent(item: ApprovalItem, allowed: boolean): boolean {
  const answer = approvals.get(item.id);
  if (!answer) return false;
  approvals.delete(item.id);
  saveAnswer(item, allowed ? "allowed" : "refused");
  answer(allowed);
  return true;
}

/** What the page and the terminal send to answer a question. Null skips it. */
export const answer = z.object({
  values: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]))
    .nullable(),
});

const inWords = (fields: Field[], values: Values) =>
  fields.flatMap(({ key, label, choices = [] }) => {
    const value = values[key];
    if (value === undefined) return [];
    if (typeof value === "boolean") return { label, text: value ? "Yes" : "No" };
    const names = [value].flat().map((one) => choices.find(({ value }) => value === one)?.label ?? one);
    return { label, text: names.join(", ") };
  });

/** Answers a question. Null skips it. */
export function answerQuestion(sessionId: string, id: number, values: Values | null) {
  const item = getItem(id);
  const answer = questions.get(id);
  if (item.type !== "question" || item.session_id !== sessionId || !answer)
    throw new Error("The agent is no longer waiting for this");
  questions.delete(item.id);
  const data = values
    ? { ...item.data, given: inWords(item.data.fields, values), answer: "answered" as const }
    : { ...item.data, answer: "skipped" as const };
  saveItem({ ...item, data });
  answer(values);
}
