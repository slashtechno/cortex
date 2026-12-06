// Pickers offer only models that can do the job: chat with tools for a task, the decision endpoint for the reviewer.
import { expect, test } from "bun:test";
import type { ProviderModels } from "@cortex/shared";
import { modelGroups } from "../src/components/ModelPicker.tsx";

const lists: ProviderModels[] = [
  {
    providerId: "p_1",
    providerName: "Ollama",
    kind: "ollama",
    models: [
      { id: "gemma4:e2b", capabilities: ["completion", "tools", "thinking"] },
      { id: "nomic-embed-text:latest", capabilities: ["embedding"] },
      { id: "deepseek-ocr:latest", capabilities: ["completion", "vision"] },
      { id: "tev1:latest", capabilities: ["decision"] },
    ],
  },
  { providerId: "p_2", providerName: "Hosted", kind: "openai-compatible", models: [{ id: "any-model" }] },
];

const labels = (use?: "task" | "reviewer") => modelGroups(lists, undefined, use).map((g) => [g.label, g.options.map((o) => o.label)]);

test("a task picker hides embedding, decision-only and tool-less models, and keeps models with no reported capabilities", () => {
  expect(labels()).toEqual([
    ["Ollama", ["gemma4:e2b"]],
    ["Hosted", ["any-model"]],
  ]);
});

test("the reviewer picker offers decision models", () => {
  expect(modelGroups(lists, (p) => p.kind !== "openai-compatible", "reviewer").map((g) => g.options.map((o) => o.label))).toEqual([["tev1:latest"]]);
});
