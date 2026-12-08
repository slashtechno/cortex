// Models grouped by provider, as one select with capability chips; a provider that did not answer says so instead of listing nothing.
import { useQuery } from "@tanstack/react-query";
import { decisionModel, type ModelRef, type ProviderModels } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { Select, type OptionGroup } from "./Select.tsx";

const SEP = "\u0000";
const refKey = (r: ModelRef | null | undefined) => (r ? `${r.providerId}${SEP}${r.model}` : "");
const parseRef = (k: string): ModelRef | null => {
  const [providerId, model] = k.split(SEP);
  return providerId && model ? { providerId, model } : null;
};

/** What a model is chosen for: a task needs chat with tools, the reviewer a decision model or any chat model, search an embedding model. */
export type ModelUse = "task" | "reviewer" | "search";
const NEEDS: Record<ModelUse, { all?: string[]; any?: string[] }> = { task: { all: ["completion", "tools"] }, reviewer: { any: ["decision", "completion"] }, search: { all: ["embedding"] } };
// A model whose server does not report capabilities is always offered.
const fits = (m: { capabilities?: string[] }, use: ModelUse) =>
  !m.capabilities || ((NEEDS[use].all ?? []).every((c) => m.capabilities!.includes(c)) && (!NEEDS[use].any || NEEDS[use].any.some((c) => m.capabilities!.includes(c))));

/**
 * The reviewer first-run setup chooses with a default model: a decision model on the same server, else on a hosted
 * provider the default itself; a local Ollama gets none, since reviews on the chat model would evict its cached prompt.
 */
export function setupReviewer(lists: ProviderModels[], model: ModelRef): ModelRef | null {
  const p = lists.find((l) => l.providerId === model.providerId);
  if (!p) return null;
  const decision = p.models.filter((m) => decisionModel(p.kind, m.capabilities)).sort((a, b) => a.id.localeCompare(b.id));
  const pick = decision.find((m) => m.id.startsWith("tev1")) ?? decision[0];
  if (pick) return { providerId: model.providerId, model: pick.id };
  return p.kind === "ollama" ? null : model;
}

/** What sets one fitting model apart; completion and tools are needed by every task, so they say nothing. */
const TAGS = ["vision", "thinking", "audio"];
const modelTags = (m: { capabilities?: string[] }) => TAGS.filter((t) => m.capabilities?.includes(t));

export function modelGroups(lists: ProviderModels[], filter?: (p: ProviderModels) => boolean, use: ModelUse = "task"): OptionGroup[] {
  return lists
    .filter((p) => !filter || filter(p))
    .map((p) => ({
      label: p.providerName,
      options: p.models
        .filter((m) => fits(m, use))
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((m) => ({ value: refKey({ providerId: p.providerId, model: m.id }), label: m.id, tags: modelTags(m) })),
    }))
    .filter((g) => g.options.length);
}

export const useModelLists = () => useQuery({ queryKey: ["models"], queryFn: api.models, staleTime: 30_000 });

/** The lists' problems, one line each: a provider that failed to answer, or one with no models pulled. */
export function ModelListNotes({ lists }: { lists: ProviderModels[] }) {
  const notes = lists.filter((p) => p.error || !p.models.length);
  if (!notes.length) return null;
  return (
    <ul className="grid gap-1 text-2">
      {notes.map((p) => (
        <li key={p.providerId} className={p.error ? "text-fail" : "text-ink-3"}>
          <span className="font-medium">{p.providerName}</span>:{" "}
          {p.error ??
            (p.kind === "ollama" ? (
              <>
                no models yet. Pull one with <code className="font-mono">ollama pull gemma4:e2b</code>.
              </>
            ) : (
              "no models listed."
            ))}
        </li>
      ))}
    </ul>
  );
}

export function ModelPicker({
  id,
  value,
  onChange,
  lists,
  filter,
  use = "task",
  placeholder,
  label,
}: {
  id?: string;
  value: ModelRef | null;
  onChange: (r: ModelRef) => void;
  lists: ProviderModels[];
  filter?: (p: ProviderModels) => boolean;
  use?: ModelUse;
  placeholder?: string;
  label?: string;
}) {
  const groups = modelGroups(lists, filter, use);
  // A chosen model the server no longer lists stays visible, so the choice is never silently replaced.
  const key = refKey(value);
  if (value && !groups.some((g) => g.options.some((o) => o.value === key))) {
    const name = lists.find((p) => p.providerId === value.providerId)?.providerName ?? "Removed provider";
    groups.push({ label: name, options: [{ value: key, label: value.model, detail: "Not listed by the server now" }] });
  }
  return (
    <Select
      id={id}
      label={label}
      mono
      value={key}
      onChange={(k) => {
        const r = parseRef(k);
        if (r) onChange(r);
      }}
      groups={groups}
      filters={TAGS}
      search
      placeholder={placeholder ?? (groups.length ? "Choose a model" : "No models")}
      disabled={!groups.length}
    />
  );
}
