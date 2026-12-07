// Pickers offer only models that can do the job: chat with tools for a task, a decision or chat model for the reviewer.
import { expect, test } from "bun:test";
import type { ProviderModels } from "@cortex/shared";
import { modelGroups, setupReviewer } from "../src/components/ModelPicker.tsx";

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

test("the reviewer picker offers decision and chat models from every provider, never embedding models", () => {
  expect(labels("reviewer")).toEqual([
    ["Ollama", ["deepseek-ocr:latest", "gemma4:e2b", "tev1:latest"]],
    ["Hosted", ["any-model"]],
  ]);
});

test("setup picks a decision model on the default's server, else a hosted default itself, else none", () => {
  expect(setupReviewer(lists, { providerId: "p_1", model: "gemma4:e2b" })).toEqual({ providerId: "p_1", model: "tev1:latest" });
  expect(setupReviewer(lists, { providerId: "p_2", model: "any-model" })).toEqual({ providerId: "p_2", model: "any-model" });
  const noDecision = lists.map((p) => ({ ...p, models: p.models.filter((m) => !m.capabilities?.includes("decision")) }));
  expect(setupReviewer(noDecision, { providerId: "p_1", model: "gemma4:e2b" })).toBeNull();
  const cloud = noDecision.map((p) => (p.kind === "ollama" ? { ...p, kind: "ollama-cloud" as const } : p));
  expect(setupReviewer(cloud, { providerId: "p_1", model: "gemma4:e2b" })).toEqual({ providerId: "p_1", model: "gemma4:e2b" });
  // A hosted server's model named "decision" is still asked through structured output, so it is not preferred.
  const hosted: ProviderModels[] = [{ providerId: "p_3", providerName: "Hosted", kind: "openai-compatible", models: [{ id: "a" }, { id: "tev1", capabilities: ["decision"] }] }];
  expect(setupReviewer(hosted, { providerId: "p_3", model: "a" })).toEqual({ providerId: "p_3", model: "a" });
});

test("options are sorted and carry the capabilities that set a model apart", () => {
  const many: ProviderModels[] = [
    {
      providerId: "p_1",
      providerName: "Ollama",
      kind: "ollama",
      models: [
        { id: "qwen3.5:4b", capabilities: ["completion", "vision", "tools", "thinking"] },
        { id: "gemma4:e2b", capabilities: ["completion", "vision", "audio", "tools", "thinking"] },
      ],
    },
    { providerId: "p_2", providerName: "Hosted", kind: "openai-compatible", models: [{ id: "any-model" }] },
  ];
  expect(modelGroups(many).map((g) => g.options.map((o) => [o.label, o.tags]))).toEqual([
    [
      ["gemma4:e2b", ["vision", "thinking", "audio"]],
      ["qwen3.5:4b", ["vision", "thinking"]],
    ],
    [["any-model", []]],
  ]);
});
