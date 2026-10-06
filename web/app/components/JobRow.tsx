import { Fragment } from "react";
import { TR, TD } from "./ui/table.tsx";
import { Button } from "./ui/button.tsx";
import { Badge } from "./ui/badge.tsx";
import { LIFECYCLE_VARIANT } from "../lib/statusVariant.ts";
import { LifecycleActions } from "./LifecycleActions.tsx";
import { formatDateTime } from "../lib/formatDate.ts";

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
  consecutiveFailures: number;
  allowedTools: string[] | null;
}

export function JobRow({
  job,
  expanded,
  onToggleView,
  onApprove,
  onReject,
  onRunNow,
  onEdit,
  onDeactivate,
  onReactivate,
  onDelete,
}: {
  job: Job;
  expanded: boolean;
  onToggleView: () => void;
  onApprove: () => void;
  onReject: () => void;
  onRunNow: () => void;
  onEdit: () => void;
  onDeactivate: () => void;
  onReactivate: () => void;
  onDelete: () => void;
}) {
  const editButton = (
    <Button size="sm" variant="outline" onClick={onEdit}>
      Edit
    </Button>
  );
  return (
    <Fragment>
      <TR>
        <TD className="font-medium">{job.name}</TD>
        <TD>
          <code className="text-xs">{job.cron}</code>
        </TD>
        <TD className="text-muted-foreground">
          {job.status === "proposed" || !job.nextRunAt ? "—" : formatDateTime(job.nextRunAt)}
          {job.status === "approved" && job.retryPending && (
            <div className="text-xs text-warning">retrying sooner after a failed run</div>
          )}
          {job.consecutiveFailures > 0 && job.status !== "proposed" && (
            <div className="text-xs text-warning">
              {job.consecutiveFailures} failed {job.consecutiveFailures === 1 ? "run" : "runs"} in a row
            </div>
          )}
        </TD>
        <TD>
          <div className="flex flex-wrap gap-1">
            <Badge variant={LIFECYCLE_VARIANT[job.status] ?? "default"}>{job.status}</Badge>
            {job.runOnce && <Badge variant="warning">once</Badge>}
            {job.allowedTools && <Badge variant="default">limited tools</Badge>}
          </div>
        </TD>
        <TD>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={onToggleView}>
              {expanded ? "Hide" : "View"}
            </Button>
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
          </div>
        </TD>
      </TR>
      {expanded && (
        <TR>
          <TD colSpan={5} className="bg-muted/30">
            <div className="flex flex-col gap-2">
              <div className="whitespace-pre-wrap text-sm">{job.goal}</div>
              <div className="text-xs text-muted-foreground">
                Tools:{" "}
                {job.allowedTools ? (
                  job.allowedTools.length > 0 ? (
                    job.allowedTools.map((name) => (
                      <code key={name} className="mr-1">
                        {name}
                      </code>
                    ))
                  ) : (
                    "none"
                  )
                ) : (
                  "every tool"
                )}
              </div>
              <div className="text-xs text-muted-foreground">
                Model:{" "}
                {job.provider ? (
                  <>
                    <code>
                      {job.provider}/{job.model}
                    </code>
                    {job.reasoningEffort && <> · reasoning effort: {job.reasoningEffort}</>} (pinned — click Edit to
                    change)
                  </>
                ) : (
                  "uses Settings → default model"
                )}
              </div>
            </div>
          </TD>
        </TR>
      )}
    </Fragment>
  );
}
