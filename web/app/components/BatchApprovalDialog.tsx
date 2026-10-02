import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { api, errorMessage, extractError } from "../lib/api.ts";
import { formatValue } from "../lib/formatValue.ts";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "./ui/dialog.tsx";
import { Button } from "./ui/button.tsx";
import { CodeBlock } from "./CodeBlock.tsx";
import { Notice } from "./Notice.tsx";
import { WarningBanner } from "./WarningBanner.tsx";

interface PendingApproval {
  sessionId: string;
  sessionTitle: string | null;
  callId: string;
  toolName: string;
  args: unknown;
  reason: string;
  alwaysRequiresHuman: boolean;
}

// Every pending approval for one job, with per-row decisions and approve/deny all. An
// alwaysRequiresHuman approval (e.g. a browser takeover) is left out of the bulk buttons and only
// offers "open this chat"; the server enforces the same exclusion.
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
  const [error, setError] = useState("");
  const navigate = useNavigate();

  async function refresh() {
    setLoading(true);
    try {
      const res = await api.jobs[":id"].approvals.$get({ param: { id: jobId } });
      if (res.ok) setApprovals((await res.json()) as PendingApproval[]);
      else setError(await extractError(res, "Couldn't load the pending approvals."));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (open) refresh();
  }, [open, jobId]);

  const bulkable = approvals.filter((a) => !a.alwaysRequiresHuman);

  // Drops rows only when the server accepted the decision; otherwise the row stays and the error shows.
  async function decide(call: () => Promise<Response>, fallback: string): Promise<boolean> {
    setError("");
    try {
      const res = await call();
      if (res.ok) return true;
      setError(await extractError(res, fallback));
    } catch (err) {
      setError(errorMessage(err));
    }
    await refresh();
    return false;
  }

  async function decideOne(a: PendingApproval, approved: boolean) {
    const ok = await decide(
      () => api.sessions[":id"].approvals[":callId"].$post({ param: { id: a.sessionId, callId: a.callId }, json: { approved } }),
      "Couldn't record the decision."
    );
    if (!ok) return;
    setApprovals((prev) => prev.filter((x) => x.callId !== a.callId));
    onDecided();
  }

  async function decideAll(approved: boolean) {
    const ok = await decide(
      () => api.jobs[":id"].approvals.decide.$post({ param: { id: jobId }, json: { approved } }),
      "Couldn't record the decisions."
    );
    if (!ok) return;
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
            {approvals.map((a) => {
              const argsText = formatValue(a.args);
              return (
                <WarningBanner key={a.callId} variant="card" className="p-3 text-sm">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="min-w-0 flex-1 truncate font-medium">{a.sessionTitle ?? "Untitled run"}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{a.toolName}</span>
                  </div>
                  {a.reason && <p className="mb-1 text-xs text-muted-foreground">{a.reason}</p>}
                  {argsText && <CodeBlock className="mb-2 max-h-24">{argsText}</CodeBlock>}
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
                </WarningBanner>
              );
            })}
          </div>
        )}

        <Notice>{error}</Notice>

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
