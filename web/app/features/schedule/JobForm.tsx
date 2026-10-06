import { useRef, useState } from "react";
import { api, extractError } from "../../lib/api.ts";
import { useAutosizeTextarea } from "../../lib/useAutosizeTextarea.ts";
import { Button } from "../../components/ui/button.tsx";
import { Checkbox } from "../../components/ui/checkbox.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Textarea } from "../../components/ui/textarea.tsx";
import { Notice } from "../../components/Notice.tsx";
import { ProviderModelPicker, useProviders, useModelsForProvider } from "../../components/ProviderModelPicker.tsx";
import { ReasoningEffortField } from "../shared/ReasoningEffortField.tsx";
import type { Job } from "./types.ts";

const DEFAULT_CRON = "0 8 * * *";

/** Create form, or the edit form when `job` is set. Remount (change `key`) to switch targets. */
export function JobForm({ job, onSaved, onCancel }: { job: Job | null; onSaved: () => void; onCancel: () => void }) {
  const [name, setName] = useState(job?.name ?? "");
  const [cron, setCron] = useState(job?.cron ?? DEFAULT_CRON);
  const [goal, setGoal] = useState(job?.goal ?? "");
  const [runOnce, setRunOnce] = useState(false);
  const [pinModel, setPinModel] = useState(job ? job.provider !== null : false);
  const [modelProvider, setModelProvider] = useState<string | null>(job?.provider ?? null);
  const [modelId, setModelId] = useState<string | null>(job?.model ?? null);
  const [reasoningEffort, setReasoningEffort] = useState<string | null>(job?.reasoningEffort ?? null);
  const [tools, setTools] = useState(job?.allowedTools?.join(", ") ?? "");
  const [error, setError] = useState<string | null>(null);
  const providers = useProviders();
  const models = useModelsForProvider(modelProvider);
  const goalRef = useRef<HTMLTextAreaElement>(null);
  useAutosizeTextarea(goalRef, goal);

  function togglePin(next: boolean) {
    setPinModel(next);
    if (next && !modelProvider) setModelProvider(providers[0]?.id ?? null);
    if (!next) {
      setModelProvider(null);
      setModelId(null);
      setReasoningEffort(null);
    }
  }

  async function submit() {
    if (!name.trim() || !goal.trim()) return;
    setError(null);
    // Empty means every tool; names are separated by commas or spaces.
    const allowedTools = tools.split(/[\s,]+/).filter(Boolean);
    // runOnce is creation-only: editing can't turn a recurring job into one that deletes itself.
    try {
      const res = job
        ? await api.jobs[":id"].$patch({
            param: { id: job.id },
            json: {
              name,
              cron,
              goal,
              provider: pinModel ? modelProvider : null,
              model: pinModel ? modelId : null,
              reasoningEffort: pinModel ? reasoningEffort : null,
              allowedTools: allowedTools.length > 0 ? allowedTools : null,
            },
          })
        : await api.jobs.$post({
            json: {
              name,
              cron,
              goal,
              runOnce,
              ...(allowedTools.length > 0 ? { allowedTools } : {}),
              ...(pinModel
                ? {
                    provider: modelProvider ?? undefined,
                    model: modelId ?? undefined,
                    reasoningEffort: reasoningEffort ?? undefined,
                  }
                : {}),
            },
          });
      if (!res.ok) return setError(await extractError(res, `failed to ${job ? "save" : "create"} job`));
      onSaved();
    } catch {
      setError(`failed to ${job ? "save" : "create"} job — check your connection`);
    }
  }

  return (
    <div className="mb-6 grid max-w-2xl grid-cols-1 gap-2 sm:grid-cols-2">
      <Input placeholder="Name (e.g. morning-news)" value={name} onChange={(e) => setName(e.target.value)} />
      <Input placeholder="Cron (e.g. 0 8 * * *)" value={cron} onChange={(e) => setCron(e.target.value)} />
      <p className="text-xs text-muted-foreground sm:col-span-2">
        Standard 5-field cron (minute hour day month weekday), evaluated in the server's clock —
        UTC in the default Docker setup, not your browser's local time.
      </p>
      <Textarea
        ref={goalRef}
        placeholder="Goal / prompt"
        value={goal}
        onChange={(e) => setGoal(e.target.value)}
        className="sm:col-span-2"
      />
      <Input
        placeholder="Tools this task may use, optional (e.g. web_search_exa, workspace_exec)"
        value={tools}
        onChange={(e) => setTools(e.target.value)}
        className="sm:col-span-2"
      />
      <p className="text-xs text-muted-foreground sm:col-span-2">
        Names separated by commas. Leave empty to allow every tool. Tools outside the list are unavailable to this
        task's runs, including after an approval.
      </p>
      {!job && (
        <label className="flex items-center gap-2 text-xs text-muted-foreground sm:col-span-2">
          <Checkbox checked={runOnce} onCheckedChange={(checked) => setRunOnce(checked === true)} />
          Run once, then delete itself — the cron field still picks WHEN that one run happens
        </label>
      )}

      <label className="flex items-center gap-2 text-xs text-muted-foreground sm:col-span-2">
        <Checkbox checked={pinModel} onCheckedChange={(checked) => togglePin(checked === true)} />
        Pin a specific model — otherwise this task always uses Settings → default model
      </label>
      {pinModel && (
        <div className="flex max-w-sm flex-col gap-2 sm:col-span-2">
          <ProviderModelPicker
            providers={providers}
            models={models}
            provider={modelProvider}
            model={modelId}
            onChangeProvider={(id) => {
              setModelProvider(id);
              setModelId(null);
            }}
            onChangeModel={setModelId}
          />
          <ReasoningEffortField
            model={models.find((m) => m.id === modelId)}
            value={reasoningEffort}
            onChange={setReasoningEffort}
          />
        </div>
      )}
      <Notice className="sm:col-span-2">{error}</Notice>
      <div className="flex gap-2 sm:col-span-2">
        <Button onClick={submit} className="self-start">
          {job ? "Save changes" : "Create task"}
        </Button>
        {job && (
          <Button variant="ghost" onClick={onCancel} className="self-start">
            Cancel
          </Button>
        )}
      </div>
    </div>
  );
}
