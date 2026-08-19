import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { api } from "../lib/api.ts";
import { PageShell, PageTitle } from "../components/PageShell.tsx";
import { Table, THead, TBody, TR, TH, TD } from "../components/ui/table.tsx";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import { Textarea } from "../components/ui/textarea.tsx";
import { Badge } from "../components/ui/badge.tsx";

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
}

const STATUS_VARIANT: Record<string, "success" | "warning" | "default"> = {
  approved: "success",
  proposed: "warning",
  deactivated: "default",
};

export default function Schedule() {
  const navigate = useNavigate();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [name, setName] = useState("");
  const [cron, setCron] = useState("0 8 * * *");
  const [goal, setGoal] = useState("");
  const [runOnce, setRunOnce] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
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
    setError(null);
  }

  function startEdit(job: Job) {
    setEditingId(job.id);
    setName(job.name);
    setCron(job.cron);
    setGoal(job.goal);
    setError(null);
  }

  async function submit() {
    if (!name.trim() || !goal.trim()) return;
    setError(null);
    // runOnce is creation-only — an edit can't flip a recurring job into one that
    // silently deletes itself next fire, or vice versa; make a new job instead.
    const res = editingId
      ? await api.jobs[":id"].$patch({ param: { id: editingId }, json: { name, cron, goal } })
      : await api.jobs.$post({ json: { name, cron, goal, runOnce } });
    if (!res.ok) {
      const body = (await res.json()) as { error?: string };
      setError(body.error ?? `failed to ${editingId ? "save" : "create"} job`);
      return;
    }
    resetForm();
    await refresh();
  }

  async function approve(id: string) {
    const res = await api.jobs[":id"].approve.$post({ param: { id } });
    if (!res.ok) alert(((await res.json()) as { error?: string }).error ?? "approve failed");
    await refresh();
  }

  async function reject(id: string) {
    if (!window.confirm("Reject this pending proposal? This can't be undone.")) return;
    const res = await api.jobs[":id"].$delete({ param: { id } });
    if (!res.ok) alert(((await res.json()) as { error?: string }).error ?? "reject failed");
    await refresh();
  }

  async function deactivate(id: string) {
    const res = await api.jobs[":id"].deactivate.$post({ param: { id } });
    if (!res.ok) alert(((await res.json()) as { error?: string }).error ?? "deactivate failed");
    await refresh();
  }

  async function reactivate(id: string) {
    const res = await api.jobs[":id"].reactivate.$post({ param: { id } });
    if (!res.ok) alert(((await res.json()) as { error?: string }).error ?? "reactivate failed");
    await refresh();
  }

  async function remove(id: string) {
    if (!window.confirm("Permanently delete this task? This can't be undone.")) return;
    if (editingId === id) resetForm();
    const res = await api.jobs[":id"].$delete({ param: { id } });
    if (!res.ok) alert(((await res.json()) as { error?: string }).error ?? "delete failed");
    await refresh();
  }

  async function runNow(id: string) {
    const res = await api.jobs[":id"].run.$post({ param: { id } });
    if (!res.ok) {
      alert(((await res.json()) as { error?: string }).error ?? "failed to run job");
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

      <div className="mb-6 flex max-w-md flex-col gap-2">
        <Input placeholder="Name (e.g. morning-news)" value={name} onChange={(e) => setName(e.target.value)} />
        <Input placeholder="Cron (e.g. 0 8 * * *)" value={cron} onChange={(e) => setCron(e.target.value)} />
        <p className="text-xs text-muted-foreground">
          Standard 5-field cron (minute hour day month weekday), evaluated in the server's clock —
          UTC in the default Docker setup, not your browser's local time.
        </p>
        <Textarea
          ref={goalRef}
          placeholder="Goal / prompt"
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
        />
        {!editingId && (
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={runOnce} onChange={(e) => setRunOnce(e.target.checked)} />
            Run once, then delete itself — the cron field still picks WHEN that one run happens
          </label>
        )}
        {error && <p className="text-xs text-destructive">{error}</p>}
        <div className="flex gap-2">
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
            <Fragment key={j.id}>
              <TR>
                <TD className="font-medium">{j.name}</TD>
                <TD>
                  <code className="text-xs">{j.cron}</code>
                </TD>
                <TD className="text-muted-foreground">
                  {j.status === "proposed" ? "—" : (j.nextRunAt ?? "—")}
                  {j.status === "approved" && j.retryPending && (
                    <div className="text-xs text-warning">retrying sooner after a failed run</div>
                  )}
                </TD>
                <TD>
                  <div className="flex flex-wrap gap-1">
                    <Badge variant={STATUS_VARIANT[j.status] ?? "default"}>{j.status}</Badge>
                    {j.runOnce && <Badge variant="warning">once</Badge>}
                  </div>
                </TD>
                <TD>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setViewingId(viewingId === j.id ? null : j.id)}
                    >
                      {viewingId === j.id ? "Hide" : "View"}
                    </Button>
                    {j.status === "proposed" && (
                      <>
                        <Button size="sm" onClick={() => approve(j.id)}>
                          Approve
                        </Button>
                        <Button size="sm" variant="destructive" onClick={() => reject(j.id)}>
                          Reject
                        </Button>
                      </>
                    )}
                    {j.status === "approved" && (
                      <>
                        <Button size="sm" variant="outline" onClick={() => runNow(j.id)}>
                          Run now
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => startEdit(j)}>
                          Edit
                        </Button>
                        <Button size="sm" variant="destructive" onClick={() => deactivate(j.id)}>
                          Deactivate
                        </Button>
                      </>
                    )}
                    {j.status === "deactivated" && (
                      <>
                        <Button size="sm" variant="outline" onClick={() => startEdit(j)}>
                          Edit
                        </Button>
                        <Button size="sm" onClick={() => reactivate(j.id)}>
                          Reactivate
                        </Button>
                        <Button size="sm" variant="destructive" onClick={() => remove(j.id)}>
                          Delete
                        </Button>
                      </>
                    )}
                  </div>
                </TD>
              </TR>
              {viewingId === j.id && (
                <TR>
                  <TD colSpan={5} className="bg-muted/30">
                    <div className="whitespace-pre-wrap text-sm">{j.goal}</div>
                  </TD>
                </TR>
              )}
            </Fragment>
          ))}
        </TBody>
      </Table>
    </PageShell>
  );
}
