// The first run: add a model provider, pick a default model, then start the first task.
import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, RefreshCw } from "lucide-react";
import { cn } from "../lib/cn.ts";
import type { ModelRef } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { sendAttached } from "../lib/attach.ts";
import { Button, errorText } from "../components/Form.tsx";
import { ProviderForm } from "../components/ProviderForm.tsx";
import { ModelListNotes, ModelPicker, useModelLists } from "../components/ModelPicker.tsx";
import { Composer } from "../components/Composer.tsx";

const STEPS = ["Provider", "Model", "First task"] as const;

function StepList({ at }: { at: number }) {
  return (
    <ol className="flex flex-wrap gap-x-5 gap-y-1 font-mono text-1">
      {STEPS.map((s, i) => (
        <li key={s} aria-current={i === at ? "step" : undefined} className={cn("flex items-center gap-1.5", i === at ? "text-ink" : "text-ink-3")}>
          {i < at ? <Check size={12} strokeWidth={2} aria-hidden className="text-ok" /> : <span className="tabular-nums">{i + 1}</span>}
          {s.toLowerCase()}
        </li>
      ))}
    </ol>
  );
}

export function Setup() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const setup = useQuery({ queryKey: ["setup"], queryFn: api.setup });
  const lists = useModelLists();
  const [model, setModel] = useState<ModelRef | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [useDetected, setUseDetected] = useState(true);

  const s = setup.data;
  const step = !s ? -1 : s.providers === 0 ? 0 : !s.defaultModel && !saved ? 1 : 2;
  const refresh = () => Promise.all(["setup", "models", "providers", "choices"].map((k) => qc.invalidateQueries({ queryKey: [k] })));

  async function addDetected(url: string) {
    setError(null);
    try {
      await api.addProvider({ kind: "ollama", name: "Ollama", url });
      await refresh();
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function chooseModel() {
    if (!model) return;
    setError(null);
    try {
      // tev1 is the reviewer Auto mode uses; when the same server has it, it is chosen too.
      const reviewer = lists.data?.find((p) => p.providerId === model.providerId && p.kind !== "openai-compatible")?.models.find((m) => m.id.startsWith("tev1"));
      await api.setChoices({ default: model, ...(reviewer ? { reviewer: { providerId: model.providerId, model: reviewer.id } } : {}) });
      setSaved(true);
      await refresh();
    } catch (e) {
      setError(errorText(e));
    }
  }

  // Kept across a failed send, so a retry does not make a second task.
  const made = useRef<string | null>(null);
  async function start(text: string) {
    made.current ??= (await api.createTask({})).id;
    const id = made.current;
    await sendAttached(id, null, text, []);
    made.current = null;
    await qc.invalidateQueries({ queryKey: ["tasks"] });
    navigate(`/t/${id}`);
  }

  return (
    <div className="min-h-dvh bg-paper">
      <div className="mx-auto flex w-full max-w-xl flex-col px-[var(--gutter)] pt-10 pb-16 md:pt-20">
        <p className="font-mono text-2 font-medium text-ink">cortex</p>
        <h1 className="mt-6 text-5 font-semibold tracking-tight">Set up a model</h1>
        <div className="mt-3">{step >= 0 && <StepList at={step} />}</div>
        {setup.error && (
          <p role="alert" className="mt-6 text-2 text-fail">
            {setup.error.message}
          </p>
        )}
        {!s && !setup.error && <p className="mt-6 text-2 text-ink-3">Loading</p>}

        {step === 0 && s && (
          <div className="mt-6">
            {s.ollama && useDetected ? (
              <div className="rounded-2 border border-rule p-4">
                <p className="text-3 text-ink">
                  Ollama answers at <span className="font-mono text-2">{s.ollama}</span>.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button variant="primary" onClick={() => void addDetected(s.ollama!)}>
                    Use this Ollama
                  </Button>
                  <Button variant="quiet" onClick={() => setUseDetected(false)}>
                    Add another provider
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <p className="mb-4 text-3 text-ink-2">Add the server your models run on.</p>
                <ProviderForm suggestedUrl={s.ollama} onSaved={() => void refresh()} submitLabel="Add and continue" />
              </>
            )}
          </div>
        )}

        {step === 1 && (
          <div className="mt-6 grid gap-4">
            <p className="text-3 text-ink-2">New tasks start on this model; you can switch per task.</p>
            {lists.data && <ModelListNotes lists={lists.data} />}
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1 basis-64">
                <ModelPicker label="Default model" value={model} onChange={setModel} lists={lists.data ?? []} />
              </div>
              <Button variant="quiet" onClick={() => void qc.invalidateQueries({ queryKey: ["models"] })}>
                <RefreshCw size={14} strokeWidth={1.75} aria-hidden className={cn(lists.isFetching && "motion-safe:animate-spin")} /> Check again
              </Button>
            </div>
            <div>
              <Button variant="primary" disabled={!model} onClick={() => void chooseModel()}>
                Continue
              </Button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="mt-6">
            <p className="mb-3 text-3 text-ink-2">What should Cortex do first?</p>
            <Composer placeholder="Research, write, or work through something" onSend={start} autoFocus />
            <p className="mt-4 text-2 text-ink-3">
              More models and connections are in{" "}
              <Link to="/settings/models" className="underline underline-offset-2">
                Settings
              </Link>
              .
            </p>
            <p className="mt-2 text-2">
              <Link to="/" className="underline underline-offset-2">
                Skip for now
              </Link>
            </p>
          </div>
        )}
        {error && (
          <p role="alert" className="mt-4 text-2 text-fail">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
