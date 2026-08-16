import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { api } from "../lib/api.ts";
import { PageShell, PageTitle } from "../components/PageShell.tsx";
import { Table, THead, TBody, TR, TH, TD } from "../components/ui/table.tsx";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import { Badge } from "../components/ui/badge.tsx";

interface Job {
  id: string;
  name: string;
  cron: string;
  goal: string;
  enabled: boolean;
  runOnce: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
}

export default function Schedule() {
  const navigate = useNavigate();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [name, setName] = useState("");
  const [cron, setCron] = useState("0 8 * * *");
  const [goal, setGoal] = useState("");
  const [runOnce, setRunOnce] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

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

  async function toggle(job: Job) {
    await api.jobs[":id"].$patch({ param: { id: job.id }, json: { enabled: !job.enabled } });
    await refresh();
  }

  async function remove(id: string) {
    if (editingId === id) resetForm();
    await api.jobs[":id"].$delete({ param: { id } });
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
      </p>

      <div className="mb-6 flex max-w-md flex-col gap-2">
        <Input placeholder="Name (e.g. morning-news)" value={name} onChange={(e) => setName(e.target.value)} />
        <Input placeholder="Cron (e.g. 0 8 * * *)" value={cron} onChange={(e) => setCron(e.target.value)} />
        <p className="text-xs text-muted-foreground">
          Standard 5-field cron (minute hour day month weekday), evaluated in the server's clock —
          UTC in the default Docker setup, not your browser's local time.
        </p>
        <Input placeholder="Goal / prompt" value={goal} onChange={(e) => setGoal(e.target.value)} />
        {!editingId && (
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={runOnce} onChange={(e) => setRunOnce(e.target.checked)} />
            Run once, then delete itself — the cron field still picks WHEN that one run happens
          </label>
        )}
        {error && <p className="text-xs text-destructive">{error}</p>}
        <div className="flex gap-2">
          <Button onClick={submit} className="self-start">
            {editingId ? "Save changes" : "Create job"}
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
            <TH>Enabled</TH>
            <TH />
          </TR>
        </THead>
        <TBody>
          {jobs.map((j) => (
            <TR key={j.id}>
              <TD className="font-medium">{j.name}</TD>
              <TD>
                <code className="text-xs">{j.cron}</code>
              </TD>
              <TD className="text-muted-foreground">{j.nextRunAt ?? "—"}</TD>
              <TD>
                <div className="flex flex-wrap gap-1">
                  <Badge variant={j.enabled ? "success" : "default"}>{j.enabled ? "yes" : "no"}</Badge>
                  {j.runOnce && <Badge variant="warning">once</Badge>}
                </div>
              </TD>
              <TD>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => runNow(j.id)}>
                    Run now
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => startEdit(j)}>
                    Edit
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => toggle(j)}>
                    {j.enabled ? "Disable" : "Enable"}
                  </Button>
                  <Button size="sm" variant="destructive" onClick={() => remove(j.id)}>
                    Delete
                  </Button>
                </div>
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </PageShell>
  );
}
