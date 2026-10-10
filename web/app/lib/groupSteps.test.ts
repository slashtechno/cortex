import { expect, test } from "bun:test";
import type { ChatItem } from "@cortex/shared";
import { describeSteps, groupSteps, stepsActive, type Step } from "./groupSteps.ts";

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

test("a group with a running call is active, and labels count commands", () => {
  const steps = [thought("1"), tool("2"), tool("3", "bash", "running"), tool("4", "connection_call")] as Step[];
  expect(stepsActive(steps)).toBe(true);
  expect(stepsActive(steps.slice(0, 2))).toBe(false);
  expect(stepsActive([tool("5", "bash", "blocked")] as Step[])).toBe(false);
  expect(describeSteps(steps)).toBe("2 commands, 1 tool call");
  expect(describeSteps([thought("1")] as Step[])).toBe("Thought");
});
