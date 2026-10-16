import { expect, test } from "bun:test";
import type { ChatItem } from "@cortex/shared";
import { describeSteps, groupSteps, type Step } from "./groupSteps.ts";

const thought = (id: string): ChatItem => ({ kind: "reasoning", id, text: "hm", streaming: false });
const tool = (id: string, name = "bash", status: "done" | "running" | "blocked" = "done"): ChatItem => ({ kind: "tool", id, name, args: {}, status });
const said = (id: string): ChatItem => ({ kind: "assistant", id, text: "hi", streaming: false });
const approval = (id: string, state: "pending" | "approved"): ChatItem => ({ kind: "approval", id, approvalId: id, tool: "bash", args: {}, reason: "", state });

test("consecutive steps join into one block and messages split them", () => {
  const blocks = groupSteps([thought("1"), tool("2"), said("3"), tool("4")]);
  expect(blocks.map((b) => b.kind)).toEqual(["steps", "item", "steps"]);
});

test("a pending approval is never folded into a group", () => {
  const blocks = groupSteps([tool("1"), approval("2", "pending"), tool("3")]);
  expect(blocks.map((b) => b.kind)).toEqual(["steps", "item", "steps"]);
  expect(groupSteps([tool("1"), approval("2", "approved")]).length).toBe(1);
});

test("labels count commands and tool calls", () => {
  const steps = [thought("1"), tool("2"), tool("3", "bash", "running"), tool("4", "connection_call")] as Step[];
  expect(describeSteps(steps)).toBe("2 commands, 1 tool call");
  expect(describeSteps([thought("1")] as Step[])).toBe("Thought");
});

const art = (id: string): ChatItem => ({ kind: "artifact", id, key: id, artifact: "mermaid", content: "graph TD" });

test("artifacts between calls form one steps block and one artifacts block", () => {
  const blocks = groupSteps([tool("1", "render_artifact"), art("a"), tool("2", "render_artifact"), art("b"), said("3")]);
  expect(blocks.map((b) => b.kind)).toEqual(["steps", "artifacts", "item"]);
  const group = blocks[1]!;
  expect(group.kind === "artifacts" && group.artifacts.map((a) => a.id)).toEqual(["a", "b"]);
  expect(group.kind === "artifacts" && group.index).toBe(1);
});

test("a message splits artifact runs", () => {
  expect(groupSteps([art("a"), said("1"), art("b")]).map((b) => b.kind)).toEqual(["artifacts", "item", "artifacts"]);
});
