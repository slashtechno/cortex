// Pickers offer only models that can do the job: chat with tools for a task, an Ollama decision model for the reviewer.
import { expect, test } from "bun:test";
import type { ProviderModels } from "@cortex/shared";
import { modelGroups, pickerGroups, setupReviewer } from "../src/components/ModelPicker.tsx";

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

const labels = (use?: "task" | "reviewer") => modelGroups(lists, use).map((g) => [g.label, g.options.map((o) => o.label)]);

test("a task picker hides embedding, decision-only and tool-less models, and keeps models with no reported capabilities", () => {
  expect(labels()).toEqual([
    ["Ollama", ["gemma4:e2b"]],
    ["Hosted", ["any-model"]],
  ]);
});

test("the reviewer picker offers only Ollama decision models, and marks a saved chat model as not one", () => {
  expect(labels("reviewer")).toEqual([["Ollama", ["tev1:latest"]]]);
  const saved = pickerGroups(lists, { providerId: "p_1", model: "gemma4:e2b" }, "reviewer").at(-1);
  expect(saved).toMatchObject({ label: "Ollama", options: [{ label: "gemma4:e2b", detail: "Not a decision model" }] });
});

test("setup picks a decision model, on the default's server first, preferring tev1's default tag; else none", () => {
  expect(setupReviewer(lists, { providerId: "p_1", model: "gemma4:e2b" })).toEqual({ providerId: "p_1", model: "tev1:latest" });
  // A hosted default still gets a decision model from another server.
  expect(setupReviewer(lists, { providerId: "p_2", model: "any-model" })).toEqual({ providerId: "p_1", model: "tev1:latest" });
  const tags: ProviderModels[] = [{ providerId: "p_4", providerName: "Ollama", kind: "ollama", models: ["laya:latest", "tev1:0.8b", "tev1:latest"].map((id) => ({ id, capabilities: ["decision"] })) }];
  expect(setupReviewer(tags, { providerId: "p_4", model: "x" })).toEqual({ providerId: "p_4", model: "tev1:latest" });
  const noDecision = lists.map((p) => ({ ...p, models: p.models.filter((m) => !m.capabilities?.includes("decision")) }));
  expect(setupReviewer(noDecision, { providerId: "p_1", model: "gemma4:e2b" })).toBeNull();
  // An OpenAI-compatible server has no decision endpoint, whatever its models report.
  const hosted: ProviderModels[] = [{ providerId: "p_3", providerName: "Hosted", kind: "openai-compatible", models: [{ id: "a" }, { id: "tev1", capabilities: ["decision"] }] }];
  expect(setupReviewer(hosted, { providerId: "p_3", model: "a" })).toBeNull();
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
