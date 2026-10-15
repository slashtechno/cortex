import { expect, test } from "bun:test";
import type { ChatItem } from "@cortex/shared";
import { artifactTarget, artifactTitle, lastTurnStart, openByDefault, type Artifact } from "./artifacts.ts";

const a = (over: Partial<Artifact>): Artifact => ({ kind: "artifact", id: "1", artifact: "mermaid", content: "graph TD", ...over });

test("a title falls back to the kind", () => {
  expect(artifactTitle(a({ title: "Flow" }))).toBe("Flow");
  expect(artifactTitle(a({}))).toBe("Diagram");
});

test("deleting a named artifact targets every version, an unnamed one just its card", () => {
  expect(artifactTarget(a({ key: "plan" }))).toBe("plan");
  expect(artifactTarget(a({}))).toBe("1");
});

test("only artifacts after the last user message start open", () => {
  expect(openByDefault(5, 3)).toBe(true);
  expect(openByDefault(2, 3)).toBe(false);
  expect(openByDefault(0, -1)).toBe(true);
});

const user = (source?: "heartbeat" | "scheduled" | "system"): ChatItem => ({ kind: "user", id: "u", text: "x", ...(source ? { source } : {}) });
const tool: ChatItem = { kind: "tool", id: "t", name: "bash", args: {}, status: "done" };

test("a heartbeat or scheduled message starts a turn, a system note does not", () => {
  expect(lastTurnStart([user(), tool, user("heartbeat"), tool])).toBe(2);
  expect(lastTurnStart([user("scheduled"), tool])).toBe(0);
  expect(lastTurnStart([user(), tool, user("system")])).toBe(0);
  expect(lastTurnStart([tool])).toBe(-1);
});
