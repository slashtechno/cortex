import type { ReactNode } from "react";
import { Button } from "./ui/button.tsx";

/** Row buttons for the proposed / approved / deactivated lifecycle shared by jobs and skills. */
export function LifecycleActions({
  status,
  onApprove,
  onReject,
  onDeactivate,
  onReactivate,
  onDelete,
  before,
}: {
  status: string;
  onApprove: () => void;
  onReject: () => void;
  onDeactivate: () => void;
  onReactivate: () => void;
  onDelete: () => void;
  /** Row-specific buttons placed ahead of the lifecycle buttons for a status. */
  before?: { approved?: ReactNode; deactivated?: ReactNode };
}) {
  return (
    <>
      {status === "proposed" && (
        <>
          <Button size="sm" onClick={onApprove}>
            Approve
          </Button>
          <Button size="sm" variant="outline-destructive" onClick={onReject}>
            Reject
          </Button>
        </>
      )}
      {status === "approved" && (
        <>
          {before?.approved}
          <Button size="sm" variant="outline-destructive" onClick={onDeactivate}>
            Deactivate
          </Button>
        </>
      )}
      {status === "deactivated" && (
        <>
          {before?.deactivated}
          <Button size="sm" onClick={onReactivate}>
            Reactivate
          </Button>
          <Button size="sm" variant="outline-destructive" onClick={onDelete}>
            Delete
          </Button>
        </>
      )}
    </>
  );
}
