import { useState } from "react";
import { api, extractError } from "../lib/api.ts";
import { Button } from "./ui/button.tsx";
import { ProviderModelPicker, useProviders, useModelsForProvider } from "./ProviderModelPicker.tsx";

// A job normally floats: at fire time, scheduler/tick.ts falls back to Settings → default model
// whenever job.provider/job.model are null. Picking a provider here PINS the job to that exact
// model forever — later changes to the default model stop applying to it. That's the correct
// behavior for e.g. "I want this specific summary written by GPT-4 no matter what," but it used
// to happen SILENTLY: propose_scheduled_task (the agent tool) always snapshots the proposing
// session's current model into the job row, with no UI indication it happened and no way to see
// or undo it — a job created while a throwaway/cheap model was active for that chat would stay
// pinned to it forever. This surfaces the pin explicitly and makes it full CRUD (set, change,
// clear back to floating), not just clearable.
export function JobModelOverride({
  jobId,
  provider,
  model,
  onChanged,
}: {
  jobId: string;
  provider: string | null;
  model: string | null;
  onChanged: (next: { provider: string | null; model: string | null }) => void;
}) {
  const providers = useProviders();
  const pinned = provider !== null;
  const [draftProvider, setDraftProvider] = useState<string | null>(null);
  const models = useModelsForProvider(pinned ? provider : draftProvider);
  const [error, setError] = useState("");

  async function save(next: { provider: string | null; model: string | null }) {
    setError("");
    const res = await api.jobs[":id"].$patch({ param: { id: jobId }, json: next });
    if (res.ok) {
      onChanged(next);
      setDraftProvider(null);
    } else {
      setError(await extractError(res, "failed to change model"));
    }
  }

  return (
    <div className="flex max-w-md flex-col gap-2 text-xs">
      <div className="flex items-center justify-between">
        <span className="font-medium text-muted-foreground">Model</span>
        {pinned ? (
          <Button size="sm" variant="ghost" onClick={() => save({ provider: null, model: null })}>
            Use default instead
          </Button>
        ) : (
          !draftProvider && (
            <Button size="sm" variant="ghost" onClick={() => setDraftProvider(providers[0]?.id ?? "")}>
              Pin a specific model
            </Button>
          )
        )}
      </div>

      {pinned && (
        <>
          <ProviderModelPicker
            providers={providers}
            models={models}
            provider={provider}
            model={model}
            onChangeProvider={(id) => save({ provider: id, model: null })}
            onChangeModel={(id) => save({ provider, model: id })}
          />
          <span className="text-muted-foreground">
            Pinned to this exact model — won't follow later changes to Settings → default model.
          </span>
        </>
      )}

      {!pinned && draftProvider && (
        <>
          <ProviderModelPicker
            providers={providers}
            models={models}
            provider={draftProvider}
            model={null}
            onChangeProvider={setDraftProvider}
            onChangeModel={(id) => save({ provider: draftProvider, model: id })}
          />
          <Button size="sm" variant="ghost" className="self-start" onClick={() => setDraftProvider(null)}>
            Cancel
          </Button>
        </>
      )}

      {!pinned && !draftProvider && (
        <span className="text-muted-foreground">Uses Settings → default model, each time this task fires.</span>
      )}

      {error && <span className="text-destructive">{error}</span>}
    </div>
  );
}
