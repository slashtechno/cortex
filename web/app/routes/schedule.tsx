import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { CalendarClock, Plus } from "lucide-react";
import type { Session } from "@cortex/shared";
import { api, extractError } from "../lib/api.ts";
import { PageShell, PageHeader } from "../components/PageShell.tsx";
import { Button } from "../components/ui/button.tsx";
import { EmptyState } from "../components/EmptyState.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { JobRow } from "../components/JobRow.tsx";
import { Callout } from "../components/Callout.tsx";
import { ListSkeleton } from "../components/ListSkeleton.tsx";
import { useLifecycleActions } from "../features/shared/useLifecycleActions.ts";
import { useProjects } from "../features/shared/useProjects.ts";
import { JobForm } from "../features/schedule/JobForm.tsx";
import type { Job } from "../features/schedule/types.ts";

export default function Schedule() {
  const navigate = useNavigate();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(true);
  // `creating` shows the empty form; `editing` shows it filled in. Remounted by key when either changes.
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Job | null>(null);
  const [error, setError] = useState("");
  const [pendingReject, setPendingReject] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const projects = useProjects();

  const refresh = useCallback(async () => {
    try {
      const [jobsRes, sessionsRes] = await Promise.all([api.jobs.$get(), api.sessions.$get()]);
      if (jobsRes.ok) setJobs(await jobsRes.json());
      else setError(await extractError(jobsRes, "failed to load tasks"));
      if (sessionsRes.ok) setSessions((await sessionsRes.json()) as Session[]);
    } catch {
      setError("failed to load tasks — check your connection");
    }
    setLoading(false);
  }, []);

  const act = useLifecycleActions(refresh, setError);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // The newest chat each task started: the sessions list is newest first.
  const lastChat = useMemo(() => {
    const byJob = new Map<string, string>();
    for (const s of sessions) if (s.jobId && !byJob.has(s.jobId)) byJob.set(s.jobId, s.id);
    return byJob;
  }, [sessions]);

  function closeForm() {
    setCreating(false);
    setEditing(null);
  }

  const approve = (id: string) => act("approve", () => api.jobs[":id"].approve.$post({ param: { id } }));
  const deactivate = (id: string) => act("deactivate", () => api.jobs[":id"].deactivate.$post({ param: { id } }));
  const reactivate = (id: string) => act("reactivate", () => api.jobs[":id"].reactivate.$post({ param: { id } }));

  // Rejecting a proposal and deleting a task are the same call.
  async function remove(id: string) {
    if (editing?.id === id) closeForm();
    await act("delete", () => api.jobs[":id"].$delete({ param: { id } }));
  }

  async function runNow(id: string) {
    setError("");
    try {
      const res = await api.jobs[":id"].run.$post({ param: { id } });
      if (!res.ok) return setError(await extractError(res, "failed to run the task"));
      const { sessionId } = (await res.json()) as { sessionId: string };
      navigate(`/?session=${sessionId}`);
    } catch {
      setError("failed to run the task — check your connection");
    }
  }

  const formOpen = creating || editing !== null;

  return (
    <PageShell>
      <PageHeader
        title="Schedule"
        description="Tasks that start a new chat on a schedule, with no memory of earlier runs. For work that should continue in one conversation, turn on that chat's heartbeat instead."
        actions={
          !formOpen && (
            <Button size="sm" onClick={() => setCreating(true)}>
              <Plus /> New task
            </Button>
          )
        }
      />

      {formOpen && (
        <JobForm
          key={editing?.id ?? "new"}
          job={editing}
          onSaved={() => {
            closeForm();
            refresh();
          }}
          onCancel={closeForm}
        />
      )}

      {error && (
        <Callout tone="error" onDismiss={() => setError("")}>
          {error}
        </Callout>
      )}

      {loading ? (
        <ListSkeleton rows={2} rowClassName="h-32" />
      ) : jobs.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title="No scheduled tasks"
          action={
            !formOpen && (
              <Button size="sm" onClick={() => setCreating(true)}>
                <Plus /> New task
              </Button>
            )
          }
        >
          A task you create here is approved at once. A task the agent proposes waits for your approval.
        </EmptyState>
      ) : (
        <div className="grid gap-4">
          {jobs.map((j) => (
            <JobRow
              key={j.id}
              job={j}
              projectName={projects.find((p) => p.id === j.projectId)?.name ?? null}
              lastChatId={lastChat.get(j.id) ?? null}
              onApprove={() => approve(j.id)}
              onReject={() => setPendingReject(j.id)}
              onRunNow={() => runNow(j.id)}
              onEdit={() => {
                setCreating(false);
                setEditing(j);
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              onDeactivate={() => deactivate(j.id)}
              onReactivate={() => reactivate(j.id)}
              onDelete={() => setPendingDelete(j.id)}
            />
          ))}
        </div>
      )}

      <ConfirmDialog
        open={pendingReject !== null}
        title="Reject proposal"
        description="Reject this proposal? It is deleted."
        confirmLabel="Reject"
        destructive
        onConfirm={async () => {
          if (pendingReject) await remove(pendingReject);
          setPendingReject(null);
        }}
        onCancel={() => setPendingReject(null)}
      />
      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete task"
        description="Delete this task? It can't be recovered."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (pendingDelete) await remove(pendingDelete);
          setPendingDelete(null);
        }}
        onCancel={() => setPendingDelete(null)}
      />
    </PageShell>
  );
}
