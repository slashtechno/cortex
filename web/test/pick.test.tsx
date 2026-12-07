// A searchable select: every typed word must match, a group's name counts, tags narrow, and empty groups go.
import { expect, test } from "bun:test";
import { filterGroups, usefulTags } from "../src/lib/pick.ts";

const groups = [
  {
    label: "Ollama",
    options: [
      { label: "gemma4:e2b", tags: ["thinking"] },
      { label: "qwen3.5:4b", tags: ["vision", "thinking"] },
    ],
  },
  {
    label: "Hosted",
    options: [
      { label: "big-model", tags: ["vision"] },
      { label: <b>Shown</b>, text: "spoken name" },
    ],
  },
];
const found = (q: string, tags?: string[]) => filterGroups(groups, q, tags).map((g) => [g.label, g.options.map((o) => o.text ?? o.label)]);

test("an empty query keeps everything, in order", () => {
  expect(found("")).toEqual([
    ["Ollama", ["gemma4:e2b", "qwen3.5:4b"]],
    ["Hosted", ["big-model", "spoken name"]],
  ]);
});

test("every word must match, in any case, and a group with no match is dropped", () => {
  expect(found("GEMMA")).toEqual([["Ollama", ["gemma4:e2b"]]]);
  expect(found("  qwen   4b ")).toEqual([["Ollama", ["qwen3.5:4b"]]]);
  expect(found("gemma qwen")).toEqual([]);
});

test("a group's name and an option's tags are searched, and `text` stands in for a label that is not a string", () => {
  expect(found("ollama qwen")).toEqual([["Ollama", ["qwen3.5:4b"]]]);
  expect(found("hosted")).toEqual([["Hosted", ["big-model", "spoken name"]]]);
  expect(found("vision")).toEqual([
    ["Ollama", ["qwen3.5:4b"]],
    ["Hosted", ["big-model"]],
  ]);
  expect(found("spoken")).toEqual([["Hosted", ["spoken name"]]]);
});

test("chosen tags narrow the list together with the query", () => {
  expect(found("", ["vision", "thinking"])).toEqual([["Ollama", ["qwen3.5:4b"]]]);
  expect(found("big", ["vision"])).toEqual([["Hosted", ["big-model"]]]);
  expect(found("gemma", ["vision"])).toEqual([]);
});

test("a tag gets a chip only when it would narrow the list", () => {
  expect(usefulTags(groups, ["tools", "vision", "thinking", "audio"])).toEqual(["vision", "thinking"]);
  expect(usefulTags([{ label: "", options: [{ label: "a", tags: ["vision"] }] }], ["vision"])).toEqual([]);
});
