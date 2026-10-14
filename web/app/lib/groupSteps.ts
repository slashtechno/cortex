import type { ChatItem } from "@cortex/shared";
import type { Artifact } from "./artifacts.ts";

export type Step = Extract<ChatItem, { kind: "reasoning" | "tool" | "approval" }>;
export type Block =
  | { kind: "item"; item: ChatItem; index: number }
  | { kind: "steps"; id: string; steps: Step[] }
  | { kind: "artifacts"; id: string; artifacts: Artifact[]; index: number };

// A call still waiting on the user stays in the transcript on its own so it cannot be missed.
const isStep = (item: ChatItem): item is Step => item.kind === "reasoning" || item.kind === "tool" || (item.kind === "approval" && item.state !== "pending");

/** A run of thinking, tool calls, settled approvals and artifacts between messages becomes one steps block, then one artifacts block. */
export function groupSteps(items: ChatItem[]): Block[] {
  const blocks: Block[] = [];
  let steps: Step[] = [];
  let artifacts: Artifact[] = [];
  let artifactsAt = 0;
  const flush = () => {
    if (steps.length) blocks.push({ kind: "steps", id: steps[0]!.id, steps });
    if (artifacts.length) blocks.push({ kind: "artifacts", id: artifacts[0]!.id, artifacts, index: artifactsAt });
    steps = [];
    artifacts = [];
  };
  items.forEach((item, index) => {
    if (isStep(item)) return void steps.push(item);
    if (item.kind === "artifact") {
      if (!artifacts.length) artifactsAt = index;
      return void artifacts.push(item);
    }
    flush();
    blocks.push({ kind: "item", item, index });
  });
  flush();
  return blocks;
}

/** "2 commands, 1 other call" style label for a collapsed group. */
export function describeSteps(steps: Step[]): string {
  const tools = steps.filter((s) => s.kind === "tool");
  const shell = tools.filter((s) => s.name === "bash").length;
  const other = tools.length - shell;
  const parts = [shell && `${shell} ${shell === 1 ? "command" : "commands"}`, other && `${other} ${other === 1 ? "tool call" : "tool calls"}`].filter(Boolean);
  return parts.length ? parts.join(", ") : "Thought";
}
