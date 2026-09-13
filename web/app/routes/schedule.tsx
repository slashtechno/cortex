import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { api, extractError } from "../lib/api.ts";
import { PageShell, PageTitle } from "../components/PageShell.tsx";
import { Table, THead, TBody, TR, TH } from "../components/ui/table.tsx";
import { Skeleton } from "../components/ui/skeleton.tsx";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import { Textarea } from "../components/ui/textarea.tsx";
import { Checkbox } from "../components/ui/checkbox.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../components/ui/select.tsx";
import { EmptyState } from "../components/EmptyState.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { JobRow } from "../components/JobRow.tsx";
import { ProviderModelPicker, useProviders, useModelsForProvider } from "../components/ProviderModelPicker.tsx";

interface Job {
  id: string;
  name: string;
  cron: string;
  goal: string;
  status: "proposed" | "approved" | "deactivated";
  runOnce: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  retryPending: boolean;
  provider: string | null;
  model: string | null;
  reasoningEffort: string | null;
}

export default function Schedule() {
  const navigate = useNavigate();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [cron, setCron] = useState("0 8 * * *");
  const [goal, setGoal] = useState("");
  const [runOnce, setRunOnce] = useState(false);
  const [pinModel, setPinModel] = useState(false);
  const [modelProvider, setModelProvider] = useState<string | null>(null);
  const [modelId, setModelId] = useState<string | null>(null);
  const [reasoningEffort, setReasoningEffort] = useState<string | null>(null);
  const [effortDraft, setEffortDraft] = useState("");
  const pickerProviders = useProviders();
  const pickerModels = useModelsForProvider(modelProvider);
  const currentModelOption = pickerModels.find((m) => m.id === modelId);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingReject, setPendingReject] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const goalRef = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = goalRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [goal]);

  async function refresh() {
    const res = await api.jobs.$get();
    setJobs(await res.json());
    setLoading(false);
  }

  useEffect(() => {
    refresh();
  }, []);

  function resetForm() {
    setEditingId(null);
    setName("");
    setCron("0 8 * * *");
    setGoal("");
    setRunOnce(false);
    setPinModel(false);
    setModelProvider(null);
    setModelId(null);
    setReasoningEffort(null);
    setEffortDraft("");
    setError(null);
  }

  function startEdit(job: Job) {
    setEditingId(job.id);
    setName(job.name);
    setCron(job.cron);
    setGoal(job.goal);
    setPinModel(job.provider !== null);
    setModelProvider(job.provider);
    setModelId(job.model);
    setReasoningEffort(job.reasoningEffort);
    setEffortDraft(job.reasoningEffort ?? "");
    setError(null);
  }

  async function submit() {
    if (!name.trim() || !goal.trim()) return;
    setError(null);
    // runOnce is creation-only — an edit can't flip a recurring job into one that
    // silently deletes itself next fire, or vice versa; make a new job instead.
    const res = editingId
      ? await api.jobs[":id"].$patch({
          param: { id: editingId },
          json: {
            name,
            cron,
            goal,
            provider: pinModel ? modelProvider : null,
            model: pinModel ? modelId : null,
            reasoningEffort: pinModel ? reasoningEffort : null,
          },
        })
      : await api.jobs.$post({
          json: {
            name,
            cron,
            goal,
            runOnce,
            ...(pinModel
              ? {
                  provider: modelProvider ?? undefined,
                  model: modelId ?? undefined,
                  reasoningEffort: reasoningEffort ?? undefined,
                }
              : {}),
          },
        });
    if (!res.ok) {
      setError(await extractError(res, `failed to ${editingId ? "save" : "create"} job`));
      return;
    }
    resetForm();
    await refresh();
  }

  async function approve(id: string) {
    const res = await api.jobs[":id"].approve.$post({ param: { id } });
    if (!res.ok) setError(await extractError(res, "approve failed"));
    await refresh();
  }

  async function reject(id: string) {
    const res = await api.jobs[":id"].$delete({ param: { id } });
    if (!res.ok) setError(await extractError(res, "reject failed"));
    await refresh();
  }

  async function deactivate(id: string) {
    const res = await api.jobs[":id"].deactivate.$post({ param: { id } });
    if (!res.ok) setError(await extractError(res, "deactivate failed"));
    await refresh();
  }

  async function reactivate(id: string) {
    const res = await api.jobs[":id"].reactivate.$post({ param: { id } });
    if (!res.ok) setError(await extractError(res, "reactivate failed"));
    await refresh();
  }

  async function remove(id: string) {
    if (editingId === id) resetForm();
    const res = await api.jobs[":id"].$delete({ param: { id } });
    if (!res.ok) setError(await extractError(res, "delete failed"));
    await refresh();
  }

  async function runNow(id: string) {
    const res = await api.jobs[":id"].run.$post({ param: { id } });
    if (!res.ok) {
      setError(await extractError(res, "failed to run job"));
      return;
    }
    const { sessionId } = (await res.json()) as { sessionId: string };
    navigate(`/?session=${sessionId}`);
  }

  return (
    <PageShell wide>
      <PageTitle>Schedule</PageTitle>
      <p className="mb-3 text-sm text-muted-foreground">
        Each run here starts a brand-new session with no memory of previous runs — for a task that
        should keep working in one ongoing conversation instead, use that chat's heartbeat toggle.
        Agent-proposed tasks land here as <code className="text-xs">proposed</code> and can't fire
        until approved; creating one yourself through the form below approves it immediately.
      </p>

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
        {!editingId && (
          <label className="flex items-center gap-2 text-xs text-muted-foreground sm:col-span-2">
            <Checkbox checked={runOnce} onCheckedChange={(checked) => setRunOnce(checked === true)} />
            Run once, then delete itself — the cron field still picks WHEN that one run happens
          </label>
        )}

        <label className="flex items-center gap-2 text-xs text-muted-foreground sm:col-span-2">
          <Checkbox
            checked={pinModel}
            onCheckedChange={(checked) => {
              const next = checked === true;
              setPinModel(next);
              if (next && !modelProvider) setModelProvider(pickerProviders[0]?.id ?? null);
              if (!next) {
                setModelProvider(null);
                setModelId(null);
                setReasoningEffort(null);
                setEffortDraft("");
              }
            }}
          />
          Pin a specific model — otherwise this task always uses Settings → default model
        </label>
        {pinModel && (
          <div className="flex max-w-sm flex-col gap-2 sm:col-span-2">
            <ProviderModelPicker
              providers={pickerProviders}
              models={pickerModels}
              provider={modelProvider}
              model={modelId}
              onChangeProvider={(id) => {
                setModelProvider(id);
                setModelId(null);
              }}
              onChangeModel={setModelId}
            />
            {currentModelOption?.reasoning !== false &&
              (currentModelOption && currentModelOption.reasoningEffortOptions.length > 0 ? (
                <Select
                  value={reasoningEffort ?? "__unset"}
                  onValueChange={(next) => setReasoningEffort(next === "__unset" ? null : next)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__unset">Reasoning effort: unset</SelectItem>
                    {currentModelOption.reasoningEffortOptions.map((o) => (
                      <SelectItem key={o} value={o}>
                        Reasoning effort: {o}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  placeholder="reasoning effort (e.g. low/medium/high) — leave blank to unset"
                  value={effortDraft}
                  onChange={(e) => setEffortDraft(e.target.value)}
                  onBlur={() => setReasoningEffort(effortDraft.trim() || null)}
                />
              ))}
          </div>
        )}
        {error && <p className="text-xs text-destructive sm:col-span-2">{error}</p>}
        <div className="flex gap-2 sm:col-span-2">
          <Button onClick={submit} className="self-start">
            {editingId ? "Save changes" : "Create task"}
          </Button>
          {editingId && (
            <Button variant="ghost" onClick={resetForm} className="self-start">
              Cancel
            </Button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
      ) : jobs.length === 0 ? (
        <EmptyState message="No scheduled tasks yet." />
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Name</TH>
              <TH>Cron</TH>
              <TH>Next run</TH>
              <TH>Status</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {jobs.map((j) => (
              <JobRow
                key={j.id}
                job={j}
                expanded={viewingId === j.id}
                onToggleView={() => setViewingId(viewingId === j.id ? null : j.id)}
                onApprove={() => approve(j.id)}
                onReject={() => setPendingReject(j.id)}
                onRunNow={() => runNow(j.id)}
                onEdit={() => startEdit(j)}
                onDeactivate={() => deactivate(j.id)}
                onReactivate={() => reactivate(j.id)}
                onDelete={() => setPendingDelete(j.id)}
              />
            ))}
          </TBody>
        </Table>
      )}

      <ConfirmDialog
        open={pendingReject !== null}
        title="Reject proposal"
        description="Reject this pending proposal? This can't be undone."
        confirmLabel="Reject"
        onConfirm={async () => {
          if (pendingReject) await reject(pendingReject);
          setPendingReject(null);
        }}
        onCancel={() => setPendingReject(null)}
      />
      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete task"
        description="Permanently delete this task? This can't be undone."
        confirmLabel="Delete"
        onConfirm={async () => {
          if (pendingDelete) await remove(pendingDelete);
          setPendingDelete(null);
        }}
        onCancel={() => setPendingDelete(null)}
      />
    </PageShell>
  );
}
