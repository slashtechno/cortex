import { Link } from "react-router";
import { Button } from "./ui/button.tsx";
import { Pill } from "./Pill.tsx";
import { Callout } from "./Callout.tsx";
import { LifecycleActions } from "./LifecycleActions.tsx";
import { formatDateTime } from "../lib/formatDate.ts";
import type { Job } from "../features/schedule/types.ts";

const STATUS_DOT = { proposed: "bg-warning", approved: "bg-success", deactivated: "bg-muted-foreground/50" } as const;
const STATUS_LABEL = { proposed: "Proposed", approved: "Active", deactivated: "Deactivated" } as const;

/** One scheduled task. A proposal from the agent shows its details open, since approving it is the review. */
export function JobRow({
  job,
  projectName,
  lastChatId,
  onRunNow,
  onEdit,
  onApprove,
  onReject,
  onDeactivate,
  onReactivate,
  onDelete,
}: {
  job: Job;
  projectName: string | null;
  // The newest chat this task started, if any.
  lastChatId: string | null;
  onRunNow: () => void;
  onEdit: () => void;
  onApprove: () => void;
  onReject: () => void;
  onDeactivate: () => void;
  onReactivate: () => void;
  onDelete: () => void;
}) {
  const editButton = (
    <Button size="sm" variant="outline" onClick={onEdit}>
      Edit
    </Button>
  );
  const proposed = job.status === "proposed";

  return (
    <article className="grid gap-3 rounded-xl border bg-card p-4">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <h2 className="min-w-0 text-sm font-semibold break-words">{job.name}</h2>
        <Pill dot={STATUS_DOT[job.status]}>{STATUS_LABEL[job.status]}</Pill>
        <Pill title={job.mode === "strict" ? "Asks before every shell command and write." : "A model decides which calls ask."}>
          {job.mode === "strict" ? "Strict" : "Auto"}
        </Pill>
        {projectName && <Pill>{projectName}</Pill>}
        {job.runOnce && <Pill>Runs once</Pill>}
        {job.allowedTools && <Pill title={job.allowedTools.join(", ") || "none"}>Limited tools</Pill>}
      </header>

      {proposed && (
        <Callout tone="warn" title="The agent proposed this task">
          It does nothing until you approve it. Rejecting it deletes it.
        </Callout>
      )}

      <p className="max-w-prose text-sm whitespace-pre-wrap">{job.goal}</p>

      <dl className="grid gap-x-6 gap-y-1 text-xs text-muted-foreground sm:grid-cols-[auto_minmax(0,1fr)]">
        <dt>Schedule</dt>
        <dd>
          <code>{job.cron}</code>
        </dd>
        {!proposed && (
          <>
            <dt>Next run</dt>
            <dd>
              {job.nextRunAt && job.status === "approved" ? formatDateTime(job.nextRunAt) : "—"}
              {job.status === "approved" && job.retryPending && <span className="text-warning"> · retrying sooner after a failed run</span>}
            </dd>
          </>
        )}
        {job.lastRunAt && (
          <>
            <dt>Last run</dt>
            <dd>
              {formatDateTime(job.lastRunAt)}
              {lastChatId && (
                <>
                  {" · "}
                  <Link to={`/?session=${lastChatId}`} className="underline underline-offset-2">
                    Open the chat
                  </Link>
                </>
              )}
            </dd>
          </>
        )}
        {job.consecutiveFailures > 0 && !proposed && (
          <>
            <dt>Failures</dt>
            <dd className="text-warning">
              {job.consecutiveFailures} failed {job.consecutiveFailures === 1 ? "run" : "runs"} in a row
            </dd>
          </>
        )}
        <dt>Tools</dt>
        <dd>
          {job.allowedTools ? (
            job.allowedTools.length > 0 ? (
              job.allowedTools.map((name) => (
                <code key={name} className="mr-1.5">
                  {name}
                </code>
              ))
            ) : (
              "none"
            )
          ) : (
            "every tool"
          )}
        </dd>
        <dt>Model</dt>
        <dd>
          {job.provider ? (
            <>
              <code>
                {job.provider}/{job.model}
              </code>
              {job.reasoningEffort && <> · reasoning {job.reasoningEffort}</>}
            </>
          ) : (
            "the default model from Settings"
          )}
        </dd>
      </dl>

      <footer className="flex flex-wrap gap-2">
        <LifecycleActions
          status={job.status}
          onApprove={onApprove}
          onReject={onReject}
          onDeactivate={onDeactivate}
          onReactivate={onReactivate}
          onDelete={onDelete}
          before={{
            approved: (
              <>
                <Button size="sm" variant="outline" onClick={onRunNow}>
                  Run now
                </Button>
                {editButton}
              </>
            ),
            deactivated: editButton,
          }}
        />
      </footer>
    </article>
  );
}
