// A task exported as Markdown.
import { expect, test } from "bun:test";
import type { TaskItem } from "@cortex/shared";
import { fromMarkdown } from "mdast-util-from-markdown";
import { exportMarkdown } from "../src/tasks/export.ts";

const items: TaskItem[] = [
  { kind: "user", seq: 1, at: 0, text: "Read it" },
  { kind: "assistant", seq: 2, at: 0, text: "", thinking: "secret thought" },
  { kind: "tool", seq: 2, callId: "c", tool: "read", args: { path: "a.md" }, state: "ok", output: "```\nfile text\n```\n# Not a heading", startedAt: 0 },
  { kind: "assistant", seq: 3, at: 0, text: "It has **one** block." },
];

test("reasoning and tool calls are only in the file when chosen", () => {
  const md = exportMarkdown("Notes", items, { reasoning: false, tools: false }, "UTC");
  expect(md).toContain("It has **one** block.");
  expect(md).not.toContain("secret thought");
  expect(md).not.toContain("file text");
});

test("output that holds a code fence of its own does not break out of its block", () => {
  const md = exportMarkdown("Notes", items, { reasoning: true, tools: true }, "UTC");
  expect(md).toContain("> secret thought");
  expect(fromMarkdown(md).children.filter((n) => n.type === "heading")).toHaveLength(3);
});
