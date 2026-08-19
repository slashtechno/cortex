import { Card, CardContent } from "./ui/card.tsx";
import { Button } from "./ui/button.tsx";
import { BrowserTakeoverPanel } from "./BrowserTakeoverPanel.tsx";

interface PendingApproval {
  [key: string]: unknown;
  capability?: unknown;
  toolName?: unknown;
  args?: unknown;
  reason?: unknown;
}

export function ApprovalCard({
  approval,
  sessionId,
  onDecide,
}: {
  approval: PendingApproval;
  sessionId: string;
  onDecide: (approved: boolean) => void;
}) {
  if (approval.capability === "browser_takeover") {
    return (
      <Card className="mb-3 border-warning/40 bg-warning/10">
        <CardContent className="flex flex-col gap-3 pt-4">
          <span className="text-sm">
            The agent needs you to take over the browser:{" "}
            <strong>{(approval.args as { reason?: string })?.reason ?? "manual step required"}</strong>
          </span>
          <BrowserTakeoverPanel sessionId={sessionId} interactive />
          <div className="flex justify-end">
            <Button size="sm" onClick={() => onDecide(true)}>
              Done — continue
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="mb-3 border-warning/40 bg-warning/10">
      <CardContent className="flex items-center justify-between gap-3 pt-4">
        <span className="text-sm">
          Approve <strong>{approval.toolName as string}</strong>?
          {approval.reason ? (
            <span className="block text-xs text-muted-foreground">{approval.reason as string}</span>
          ) : null}
        </span>
        <div className="flex shrink-0 gap-2">
          <Button size="sm" onClick={() => onDecide(true)}>
            Approve
          </Button>
          <Button size="sm" variant="outline" onClick={() => onDecide(false)}>
            Deny
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
