// Settings, Models: the default for new tasks, the one for background work, the Auto reviewer, and web search's key.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ModelChoices, ModelRef } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { Button, Field, Row, TextInput, errorText } from "../../components/Form.tsx";
import { SectionTitle } from "../../components/Page.tsx";
import { ModelListNotes, ModelPicker, useModelLists } from "../../components/ModelPicker.tsx";
import { useToast } from "../../components/Toaster.tsx";

const CHOICES: { key: keyof ModelChoices; label: string; detail: string }[] = [
  { key: "default", label: "Default", detail: "New tasks start on this model, and tasks whose provider was removed use it." },
  { key: "background", label: "Background", detail: "Compacts long tasks. Uses the default when not set." },
  { key: "reviewer", label: "Reviewer", detail: "Judges calls in Auto mode through Ollama's decision endpoint, such as tev1. Until one is chosen, Auto asks for every call it would send for review." },
];

export function Models() {
  const qc = useQueryClient();
  const toast = useToast();
  const lists = useModelLists();
  const choices = useQuery({ queryKey: ["choices"], queryFn: api.choices });
  const [errors, setErrors] = useState<Partial<Record<keyof ModelChoices, string>>>({});

  async function choose(key: keyof ModelChoices, ref: ModelRef | null) {
    setErrors((e) => ({ ...e, [key]: undefined }));
    try {
      qc.setQueryData(["choices"], await api.setChoices({ [key]: ref }));
      await qc.invalidateQueries({ queryKey: ["setup"] });
      toast.add({ title: ref ? `${CHOICES.find((c) => c.key === key)!.label} model set to ${ref.model}` : `${CHOICES.find((c) => c.key === key)!.label} model cleared` });
    } catch (e) {
      setErrors((x) => ({ ...x, [key]: errorText(e) }));
    }
  }

  return (
    <>
      <SectionTitle>models</SectionTitle>
      {lists.data && (
        <div className="mb-2">
          <ModelListNotes lists={lists.data} />
        </div>
      )}
      {(lists.error ?? choices.error) && (
        <p role="alert" className="text-2 text-fail">
          {(lists.error ?? choices.error)!.message}
        </p>
      )}
      {CHOICES.map((c) => (
        <Row
          key={c.key}
          stack
          aside={
            <div className="flex w-full items-center gap-2 sm:w-72">
              <ModelPicker
                label={`${c.label} model`}
                value={choices.data?.[c.key] ?? null}
                onChange={(r) => void choose(c.key, r)}
                lists={lists.data ?? []}
                {...(c.key === "reviewer" ? { filter: (p: { kind: string }) => p.kind !== "openai-compatible", use: "reviewer" as const } : {})}
                placeholder={c.key === "default" ? "Choose a model" : "Not set"}
              />
              {c.key !== "default" && choices.data?.[c.key] && (
                <Button variant="quiet" onClick={() => void choose(c.key, null)}>
                  Clear
                </Button>
              )}
            </div>
          }
        >
          <p className="text-3 text-ink">{c.label}</p>
          <p className="text-2 text-ink-3">{c.detail}</p>
          {errors[c.key] && (
            <p role="alert" className="text-2 text-fail">
              {errors[c.key]}
            </p>
          )}
        </Row>
      ))}
      <SearchKey />
    </>
  );
}

function SearchKey() {
  const qc = useQueryClient();
  const toast = useToast();
  const state = useQuery({ queryKey: ["search"], queryFn: api.searchKey });
  const [key, setKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  async function save(value: string | null) {
    setError(null);
    try {
      qc.setQueryData(["search"], await api.setSearchKey(value));
      setKey("");
      toast.add({ title: value ? "Search key saved" : "Search key removed" });
    } catch (e) {
      setError(errorText(e));
    }
  }
  return (
    <>
      <SectionTitle>web search</SectionTitle>
      <form
        className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          if (key.trim()) void save(key.trim());
        }}
      >
        <Field label="Exa API key" hint={state.data?.hasKey ? "Saved. Searches use it." : "Optional. Without one, searches use Exa's free tier."} error={error}>
          {(id, d) => (
            <TextInput
              id={id}
              aria-describedby={d}
              type="password"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              autoComplete="off"
              placeholder={state.data?.hasKey ? "Enter a new key to replace it" : ""}
            />
          )}
        </Field>
        <div className="flex gap-2">
          <Button variant="primary" type="submit" disabled={!key.trim()}>
            Save
          </Button>
          {state.data?.hasKey && (
            <Button variant="danger" onClick={() => void save(null)}>
              Remove
            </Button>
          )}
        </div>
      </form>
    </>
  );
}
