import { Card, CardContent } from "./ui/card.tsx";
import { Button } from "./ui/button.tsx";
import { BrowserTakeoverPanel } from "./BrowserTakeoverPanel.tsx";
import { formatValue } from "../lib/formatValue.ts";

interface PendingApproval {
  [key: string]: unknown;
  toolName?: unknown;
  args?: unknown;
  reason?: unknown;
  alwaysRequiresHuman?: unknown;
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
  // Keyed by tool name on purpose, not by the generic alwaysRequiresHuman flag (see
  // BatchApprovalDialog.tsx, which correctly uses that flag) — this branch renders a live,
  // interactive browser view, UI that's specific to what browser_request_takeover actually needs
  // a human to do, not a generic "a human must look at this" framing that would apply to any
  // future alwaysRequiresHuman tool. A different alwaysRequiresHuman tool falls through to the
  // generic card below, which still works (shows the reason, still gates on approve/deny) — it
  // just won't get bespoke UI like this one has, until it earns its own branch here.
  if (approval.toolName === "browser_request_takeover") {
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

  // Every approval under the tier model is tier-3 (egress, classified on content) — the content
  // that actually got flagged is the whole reason a human needs to look at this, so it's shown in
  // full, not tucked behind a details toggle the reviewer might skip past.
  const content = formatValue(approval.args);

  return (
    <Card className="mb-3 border-warning/40 bg-warning/10">
      <CardContent className="flex flex-col gap-3 pt-4">
        <div className="text-sm">
          Approve <strong>{approval.toolName as string}</strong>?
          {approval.reason ? (
            <span className="mt-1 block text-xs text-muted-foreground">{approval.reason as string}</span>
          ) : null}
        </div>
        {content && (
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border/60 bg-background/50 p-2 font-mono text-xs">
            {content}
          </pre>
        )}
        <div className="flex justify-end gap-2">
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
