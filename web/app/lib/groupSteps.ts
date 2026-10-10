import type { ChatItem } from "@cortex/shared";

export type Step = Extract<ChatItem, { kind: "reasoning" | "tool" | "approval" }>;
export type Block = { kind: "item"; item: ChatItem; index: number } | { kind: "steps"; id: string; steps: Step[] };

// A call still waiting on the user stays in the transcript on its own so it cannot be missed.
const isStep = (item: ChatItem): item is Step => item.kind === "reasoning" || item.kind === "tool" || (item.kind === "approval" && item.state !== "pending");

/** Runs of thinking, tool calls and settled approvals become one block; everything else stays as it is. */
export function groupSteps(items: ChatItem[]): Block[] {
  const blocks: Block[] = [];
  items.forEach((item, index) => {
    if (!isStep(item)) return void blocks.push({ kind: "item", item, index });
    const last = blocks.at(-1);
    if (last?.kind === "steps") last.steps.push(item);
    else blocks.push({ kind: "steps", id: item.id, steps: [item] });
  });
  return blocks;
}

/** Whether something in the group is still going, which keeps it open. A blocked call is a finished result; its approval shows on its own. */
export const stepsActive = (steps: Step[]): boolean =>
  steps.some((s) => (s.kind === "tool" && s.status === "running") || (s.kind === "reasoning" && s.streaming));

/** "2 commands, 1 other call" style label for a collapsed group. */
export function describeSteps(steps: Step[]): string {
  const tools = steps.filter((s) => s.kind === "tool");
  const shell = tools.filter((s) => s.name === "bash").length;
  const other = tools.length - shell;
  const parts = [shell && `${shell} ${shell === 1 ? "command" : "commands"}`, other && `${other} ${other === 1 ? "tool call" : "tool calls"}`].filter(Boolean);
  return parts.length ? parts.join(", ") : "Thought";
}
