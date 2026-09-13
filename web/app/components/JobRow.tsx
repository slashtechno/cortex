import { Fragment } from "react";
import { TR, TD } from "./ui/table.tsx";
import { Button } from "./ui/button.tsx";
import { Badge } from "./ui/badge.tsx";
import { STATUS_VARIANT } from "../lib/statusVariant.ts";
import { formatDateTime } from "../lib/formatDate.ts";
import { JobModelOverride } from "./JobModelOverride.tsx";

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
  onModelChanged,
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
  onModelChanged: (next: { provider: string | null; model: string | null }) => void;
}) {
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
        </TD>
        <TD>
          <div className="flex flex-wrap gap-1">
            <Badge variant={STATUS_VARIANT[job.status] ?? "default"}>{job.status}</Badge>
            {job.runOnce && <Badge variant="warning">once</Badge>}
          </div>
        </TD>
        <TD>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={onToggleView}>
              {expanded ? "Hide" : "View"}
            </Button>
            {job.status === "proposed" && (
              <>
                <Button size="sm" onClick={onApprove}>
                  Approve
                </Button>
                <Button size="sm" variant="outline-destructive" onClick={onReject}>
                  Reject
                </Button>
              </>
            )}
            {job.status === "approved" && (
              <>
                <Button size="sm" variant="outline" onClick={onRunNow}>
                  Run now
                </Button>
                <Button size="sm" variant="outline" onClick={onEdit}>
                  Edit
                </Button>
                <Button size="sm" variant="outline-destructive" onClick={onDeactivate}>
                  Deactivate
                </Button>
              </>
            )}
            {job.status === "deactivated" && (
              <>
                <Button size="sm" variant="outline" onClick={onEdit}>
                  Edit
                </Button>
                <Button size="sm" onClick={onReactivate}>
                  Reactivate
                </Button>
                <Button size="sm" variant="outline-destructive" onClick={onDelete}>
                  Delete
                </Button>
              </>
            )}
          </div>
        </TD>
      </TR>
      {expanded && (
        <TR>
          <TD colSpan={5} className="bg-muted/30">
            <div className="flex flex-col gap-3">
              <div className="whitespace-pre-wrap text-sm">{job.goal}</div>
              <JobModelOverride jobId={job.id} provider={job.provider} model={job.model} onChanged={onModelChanged} />
            </div>
          </TD>
        </TR>
      )}
    </Fragment>
  );
}
