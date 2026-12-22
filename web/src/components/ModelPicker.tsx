// Models grouped by provider, as one select with capability chips; a provider that did not answer says so instead of listing nothing.
import type { ReactNode } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { decisionModel, type ModelRef, type ProviderKind, type ProviderModels } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { Select, type OptionGroup } from "./Select.tsx";

const SEP = "\u0000";
const refKey = (r: ModelRef | null | undefined) => (r ? `${r.providerId}${SEP}${r.model}` : "");
const parseRef = (k: string): ModelRef | null => {
  const [providerId, model] = k.split(SEP);
  return providerId && model ? { providerId, model } : null;
};

/** What a model is chosen for: a task needs chat with tools, the reviewer a decision model, search an embedding model. */
export type ModelUse = "task" | "reviewer" | "search";
const NEEDS: Record<Exclude<ModelUse, "reviewer">, string[]> = { task: ["completion", "tools"], search: ["embedding"] };
/** Why a chosen model that its server lists is not offered. */
const UNFIT: Record<ModelUse, string> = { task: "Cannot run tasks", reviewer: "Not a decision model", search: "Not an embedding model" };
/** What a picker with nothing to offer says, in place of its placeholder. */
const NONE: Record<ModelUse, string> = { task: "No models", reviewer: "No decision models", search: "No embedding models" };
// The reviewer takes only a listed decision model; for the rest, a model whose server does not report capabilities is always offered.
const fits = (kind: ProviderKind, m: { capabilities?: string[] }, use: ModelUse) =>
  use === "reviewer" ? decisionModel(kind, m.capabilities) : !m.capabilities || NEEDS[use].every((c) => m.capabilities!.includes(c));

/** The default tag of the decision model setup prefers; tev1's smaller tags missed most dangerous calls. */
const PREFERRED_REVIEWER = ["tev1", "tev1:latest"];

/** The reviewer first-run setup chooses: a decision model, on the default model's server first; none when no server lists one. */
export function setupReviewer(lists: ModelList[], model: ModelRef): ModelRef | null {
  const ordered = [...lists].sort((a, b) => Number(b.providerId === model.providerId) - Number(a.providerId === model.providerId));
  for (const p of ordered) {
    const decision = p.models.filter((m) => decisionModel(p.kind, m.capabilities)).map((m) => m.id);
    const pick = decision.find((id) => PREFERRED_REVIEWER.includes(id)) ?? decision.sort()[0];
    if (pick) return { providerId: p.providerId, model: pick };
  }
  return null;
}

/** What sets one fitting model apart; completion and tools are needed by every task, so they say nothing. */
const TAGS = ["vision", "thinking", "audio"];
const modelTags = (m: { capabilities?: string[] }) => TAGS.filter((t) => m.capabilities?.includes(t));

export function modelGroups(lists: ModelList[], use: ModelUse = "task"): OptionGroup[] {
  return lists
    .map((p) => ({
      label: p.providerName,
      options: p.models
        .filter((m) => fits(p.kind, m, use))
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((m) => ({ value: refKey({ providerId: p.providerId, model: m.id }), label: m.id, tags: modelTags(m) })),
    }))
    .filter((g) => g.options.length);
}

/**
 * The picker's groups. A chosen model not among them stays visible, so the choice is never silently replaced: under its
 * provider, "Removed provider" only once the providers are known and it is not one; marked unfit when listed, "Not listed" when its list answered without it.
 */
export function pickerGroups(lists: ModelList[] | undefined, value: ModelRef | null, use: ModelUse = "task"): OptionGroup[] {
  const groups = modelGroups(lists ?? [], use);
  const key = refKey(value);
  if (!value || groups.some((g) => g.options.some((o) => o.value === key))) return groups;
  const list = lists?.find((p) => p.providerId === value.providerId);
  const answered = list && !list.pending && !list.error;
  const detail = list?.models.some((m) => m.id === value.model) ? UNFIT[use] : answered ? "Not listed by the server now" : null;
  return [...groups, { label: list?.providerName ?? (lists ? "Removed provider" : ""), options: [{ value: key, label: value.model, ...(detail ? { detail } : {}) }] }];
}

/** A provider's models; `pending` while its server has not answered yet. */
export type ModelList = ProviderModels & { pending?: boolean };

// A picker opened again within this reuses the lists; pulling a model shows after it.
const LISTS_STALE_MS = 30_000;

/**
 * Every stored provider's models, each fetched on its own so a slow server holds back only its own group.
 * `data` is undefined until the providers are known, then has one entry per provider, `pending` until it answers.
 */
export function useModelLists() {
  const providers = useQuery({ queryKey: ["providers"], queryFn: api.providers });
  const lists = useQueries({
    queries: (providers.data ?? []).map((p) => ({ queryKey: ["models", p.id], queryFn: () => api.providerModels(p.id), staleTime: LISTS_STALE_MS })),
  });
  const data = providers.data?.map(
    (p, i): ModelList => lists[i]?.data ?? { providerId: p.id, providerName: p.name, kind: p.kind, models: [], ...(lists[i]?.error ? { error: lists[i].error.message } : { pending: true }) },
  );
  return { data, error: providers.error, isFetching: providers.isFetching || lists.some((q) => q.isFetching) };
}

/** The lists' problems, one line each: a provider that failed to answer, or one with no models pulled. `errors` false: where a provider that cannot be reached is shown elsewhere, as on Home. */
export function ModelListNotes({ lists, errors = true }: { lists: ModelList[]; errors?: boolean }) {
  const notes = lists.filter((p) => (p.error ? errors : !p.pending && !p.models.length));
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
  use = "task",
  placeholder,
  label,
  quiet,
  disabled,
}: {
  id?: string;
  value: ModelRef | null;
  onChange: (r: ModelRef) => void;
  /** Undefined until the providers are known. */
  lists: ModelList[] | undefined;
  use?: ModelUse;
  placeholder?: string;
  label?: string;
  /** The icon of a frameless trigger, in a bar such as the composer's. */
  quiet?: ReactNode;
  disabled?: boolean;
}) {
  const groups = pickerGroups(lists, value, use);
  const key = refKey(value);
  return (
    <Select
      id={id}
      label={label}
      mono={!quiet}
      quiet={quiet}
      value={key}
      onChange={(k) => {
        const r = parseRef(k);
        if (r) onChange(r);
      }}
      groups={groups}
      filters={TAGS}
      search
      placeholder={groups.length ? (placeholder ?? "Choose a model") : NONE[use]}
      disabled={disabled || !groups.length}
    />
  );
}
