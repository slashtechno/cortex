import { Button } from "./ui/button.tsx";
import { BrowserTakeoverPanel } from "./BrowserTakeoverPanel.tsx";
import { CodeBlock } from "./CodeBlock.tsx";
import { WarningBanner } from "./WarningBanner.tsx";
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
  // A browser takeover gets its own UI; other alwaysRequiresHuman tools use the generic card below.
  if (approval.toolName === "browser_request_takeover") {
    return (
      <WarningBanner variant="card" className="mb-3 flex flex-col gap-3 p-4">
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
      </WarningBanner>
    );
  }

  // The flagged content is shown in full: it is why a human has to look at this call.
  const content = formatValue(approval.args);

  return (
    <WarningBanner variant="card" className="mb-3 flex flex-col gap-3 p-4">
      <div className="text-sm">
        Approve <strong>{approval.toolName as string}</strong>?
        {approval.reason ? (
          <span className="mt-1 block text-xs text-muted-foreground">{approval.reason as string}</span>
        ) : null}
      </div>
      {content && <CodeBlock>{content}</CodeBlock>}
      <div className="flex justify-end gap-2">
        <Button size="sm" onClick={() => onDecide(true)}>
          Approve
        </Button>
        <Button size="sm" variant="outline" onClick={() => onDecide(false)}>
          Deny
        </Button>
      </div>
    </WarningBanner>
  );
}
