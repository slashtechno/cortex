import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { api, extractError } from "../lib/api.ts";
import { PageShell, PageTitle } from "../components/PageShell.tsx";
import { Table, THead, TBody, TR, TH } from "../components/ui/table.tsx";
import { EmptyState } from "../components/EmptyState.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { JobRow } from "../components/JobRow.tsx";
import { Notice } from "../components/Notice.tsx";
import { ListSkeleton } from "../components/ListSkeleton.tsx";
import { useLifecycleActions } from "../features/shared/useLifecycleActions.ts";
import { JobForm } from "../features/schedule/JobForm.tsx";
import type { Job } from "../features/schedule/types.ts";

export default function Schedule() {
  const navigate = useNavigate();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Job | null>(null);
  // Bumped to remount the form after a save or cancel, which clears its fields.
  const [formKey, setFormKey] = useState(0);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [pendingReject, setPendingReject] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await api.jobs.$get();
      if (res.ok) setJobs(await res.json());
      else setError(await extractError(res, "failed to load tasks"));
    } catch {
      setError("failed to load tasks — check your connection");
    }
    setLoading(false);
  }, []);

  const act = useLifecycleActions(refresh, setError);

  useEffect(() => {
    refresh();
  }, [refresh]);

  function resetForm() {
    setEditing(null);
    setFormKey((k) => k + 1);
  }

  const approve = (id: string) => act("approve", () => api.jobs[":id"].approve.$post({ param: { id } }));
  const deactivate = (id: string) => act("deactivate", () => api.jobs[":id"].deactivate.$post({ param: { id } }));
  const reactivate = (id: string) => act("reactivate", () => api.jobs[":id"].reactivate.$post({ param: { id } }));

  // Rejecting a proposal and deleting a task are the same call.
  async function remove(id: string) {
    if (editing?.id === id) resetForm();
    await act("delete", () => api.jobs[":id"].$delete({ param: { id } }));
  }

  async function runNow(id: string) {
    setError("");
    try {
      const res = await api.jobs[":id"].run.$post({ param: { id } });
      if (!res.ok) return setError(await extractError(res, "failed to run job"));
      const { sessionId } = (await res.json()) as { sessionId: string };
      navigate(`/?session=${sessionId}`);
    } catch {
      setError("failed to run job — check your connection");
    }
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

      <JobForm
        key={`${editing?.id ?? "new"}:${formKey}`}
        job={editing}
        onSaved={() => {
          resetForm();
          refresh();
        }}
        onCancel={resetForm}
      />

      <Notice className="mb-3 text-sm">{error}</Notice>

      {loading ? (
        <ListSkeleton />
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
                onEdit={() => setEditing(j)}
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
          if (pendingReject) await remove(pendingReject);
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
