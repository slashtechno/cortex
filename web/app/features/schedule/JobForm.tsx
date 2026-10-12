import { useRef, useState } from "react";
import { api, extractError } from "../../lib/api.ts";
import { useAutosizeTextarea } from "../../lib/useAutosizeTextarea.ts";
import { Button } from "../../components/ui/button.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Textarea } from "../../components/ui/textarea.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select.tsx";
import { Field } from "../../components/Field.tsx";
import { Notice } from "../../components/Notice.tsx";
import { SettingSwitch } from "../../components/SettingSwitch.tsx";
import { ProviderModelPicker, useProviders, useModelsForProvider } from "../../components/ProviderModelPicker.tsx";
import { ReasoningEffortField } from "../shared/ReasoningEffortField.tsx";
import { ApprovalModeControl, MODE_HINT } from "../shared/ApprovalModeControl.tsx";
import { useProjects } from "../../lib/sessions.ts";
import type { Job } from "./types.ts";

const DEFAULT_CRON = "0 8 * * *";
const NO_PROJECT = "__none";

/** Create form, or the edit form when `job` is set. Remount (change `key`) to switch targets. */
export function JobForm({ job, onSaved, onCancel }: { job: Job | null; onSaved: () => void; onCancel: () => void }) {
  const [name, setName] = useState(job?.name ?? "");
  const [cron, setCron] = useState(job?.cron ?? DEFAULT_CRON);
  const [goal, setGoal] = useState(job?.goal ?? "");
  const [mode, setMode] = useState(job?.mode ?? "strict");
  const [projectId, setProjectId] = useState<string | null>(job?.projectId ?? null);
  const [runOnce, setRunOnce] = useState(false);
  const [pinModel, setPinModel] = useState(job ? job.provider !== null : false);
  const [modelProvider, setModelProvider] = useState<string | null>(job?.provider ?? null);
  const [modelId, setModelId] = useState<string | null>(job?.model ?? null);
  const [reasoningEffort, setReasoningEffort] = useState<string | null>(job?.reasoningEffort ?? null);
  const [tools, setTools] = useState(job?.allowedTools?.join(", ") ?? "");
  const [error, setError] = useState<string | null>(null);
  const providers = useProviders();
  const [allProjects] = useProjects();
  const projects = allProjects.filter((p) => !p.archived || p.id === projectId);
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
              mode,
              projectId,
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
              mode,
              projectId,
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
      if (!res.ok) return setError(await extractError(res, `failed to ${job ? "save" : "create"} task`));
      onSaved();
    } catch {
      setError(`failed to ${job ? "save" : "create"} task — check your connection`);
    }
  }

  return (
    <section className="grid max-w-2xl gap-4 rounded-xl border bg-card p-4">
      <h2 className="text-sm font-semibold">{job ? `Edit ${job.name}` : "New task"}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name">
          <Input placeholder="e.g. morning-news" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Schedule (cron)" hint="Five fields: minute hour day month weekday. Read in the server's clock, which is UTC in the default Docker setup.">
          <Input value={cron} onChange={(e) => setCron(e.target.value)} className="font-mono" />
        </Field>
        <Field label="What it should do" className="sm:col-span-2">
          <Textarea ref={goalRef} placeholder="The instruction each run starts with" value={goal} onChange={(e) => setGoal(e.target.value)} />
        </Field>

        <div className="grid gap-1.5">
          <span className="text-xs font-medium">Approval mode</span>
          <div>
            <ApprovalModeControl value={mode} onChange={setMode} label="Approval mode for each run" />
          </div>
          <span className="text-xs text-muted-foreground">
            {MODE_HINT[mode]} Nobody is there during a run, so a call that needs approval is denied.
          </span>
        </div>
        <Field label="Project" hint="Its runs work in the project's folder.">
          <Select value={projectId ?? NO_PROJECT} onValueChange={(v) => setProjectId(v === NO_PROJECT ? null : v)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_PROJECT}>No project</SelectItem>
              {projects.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <Field label="Allowed tools (optional)" hint="Tool names separated by commas, for example bash, connection_call. Empty allows every tool." className="sm:col-span-2">
          <Input value={tools} onChange={(e) => setTools(e.target.value)} />
        </Field>

        {!job && (
          <div className="sm:col-span-2">
            <SettingSwitch compact label="Run once, then delete the task" hint="The schedule still decides when that run happens." checked={runOnce} onChange={setRunOnce} />
          </div>
        )}
        <div className="sm:col-span-2">
          <SettingSwitch compact label="Pin a model" hint="Otherwise each run uses the default model from Settings." checked={pinModel} onChange={togglePin} />
        </div>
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
            <ReasoningEffortField model={models.find((m) => m.id === modelId)} value={reasoningEffort} onChange={setReasoningEffort} />
          </div>
        )}
      </div>
      <Notice>{error}</Notice>
      <div className="flex gap-2">
        <Button onClick={submit} disabled={!name.trim() || !goal.trim()}>
          {job ? "Save changes" : "Create task"}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </section>
  );
}
