import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { api } from "../lib/api.ts";
import { formatValue } from "../lib/formatValue.ts";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "./ui/dialog.tsx";
import { Button } from "./ui/button.tsx";

interface PendingApproval {
  sessionId: string;
  sessionTitle: string | null;
  callId: string;
  toolName: string;
  args: unknown;
  reason: string;
  alwaysRequiresHuman: boolean;
}

// A job's N simultaneously-paused runs share one root cause most of the time (the same
// scheduled goal hit the same classifier trigger N times) — reviewing them one full chat at a
// time is the exact "chasing N stuck rows" pain the rewrite's job-as-first-class-relation was
// meant to fix. This is the batch view: every pending approval for one job, in one place, with
// "decide all" alongside per-row decisions for the case where they're NOT all the same call.
//
// An alwaysRequiresHuman approval (e.g. a browser takeover) is excluded from bulk decisions — it
// needs the human to actually drive that session, not just click approve, so it only offers
// "open this chat". The server enforces the same exclusion independently (see
// routes/scheduler.ts's /jobs/:id/approvals/decide) — this filter is a UI convenience, not the
// actual guarantee.
export function BatchApprovalDialog({
  jobId,
  jobTitle,
  open,
  onOpenChange,
  onDecided,
}: {
  jobId: string;
  jobTitle: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDecided: () => void;
}) {
  const [approvals, setApprovals] = useState<PendingApproval[]>([]);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  async function refresh() {
    setLoading(true);
    try {
      const res = await api.jobs[":id"].approvals.$get({ param: { id: jobId } });
      if (res.ok) setApprovals((await res.json()) as PendingApproval[]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (open) refresh();
  }, [open, jobId]);

  const bulkable = approvals.filter((a) => !a.alwaysRequiresHuman);

  async function decideOne(a: PendingApproval, approved: boolean) {
    await api.sessions[":id"].approvals[":callId"].$post({
      param: { id: a.sessionId, callId: a.callId },
      json: { approved },
    });
    setApprovals((prev) => prev.filter((x) => x.callId !== a.callId));
    onDecided();
  }

  async function decideAll(approved: boolean) {
    await api.jobs[":id"].approvals.decide.$post({ param: { id: jobId }, json: { approved } });
    setApprovals((prev) => prev.filter((a) => !bulkable.includes(a)));
    onDecided();
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{jobTitle} — pending approvals</DialogTitle>
        </DialogHeader>

        {loading && approvals.length === 0 ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : approvals.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing left to review.</p>
        ) : (
          <div className="flex max-h-96 flex-col gap-2 overflow-y-auto">
            {approvals.map((a) => (
              <div key={a.callId} className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="min-w-0 flex-1 truncate font-medium">{a.sessionTitle ?? "Untitled run"}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{a.toolName}</span>
                </div>
                {a.reason && <p className="mb-1 text-xs text-muted-foreground">{a.reason}</p>}
                {formatValue(a.args) && (
                  <pre className="mb-2 max-h-24 overflow-auto whitespace-pre-wrap break-all rounded border border-border/60 bg-background/50 p-2 font-mono text-xs">
                    {formatValue(a.args)}
                  </pre>
                )}
                <div className="flex justify-end gap-2">
                  {a.alwaysRequiresHuman ? (
                    <Button size="sm" variant="outline" onClick={() => navigate(`/?session=${a.sessionId}`)}>
                      Open chat
                    </Button>
                  ) : (
                    <>
                      <Button size="sm" onClick={() => decideOne(a, true)}>
                        Approve
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => decideOne(a, false)}>
                        Deny
                      </Button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {bulkable.length > 1 && (
          <DialogFooter>
            <Button variant="outline" onClick={() => decideAll(false)}>
              Deny all ({bulkable.length})
            </Button>
            <Button onClick={() => decideAll(true)}>Approve all ({bulkable.length})</Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
