import { useState } from "react";
import { useSearchParams } from "react-router";
import { decideApproval } from "../lib/chatActions.ts";
import { useChatView } from "../lib/useChatView.ts";
import { useSessions } from "../lib/sessions.ts";
import { Button } from "../components/ui/button.tsx";
import { BrowserTakeoverPanel } from "../features/chat/BrowserTakeoverPanel.tsx";
import { browserActivity } from "../features/chat/browser.ts";

/** The agent's browser in a window of its own, opened from the chat. */
export default function BrowserWindow() {
  const sessionId = useSearchParams()[0].get("session");
  const [sessions] = useSessions();
  const { view } = useChatView(sessionId);
  const [deciding, setDeciding] = useState(false);
  const { takeover } = browserActivity(view?.items ?? []);
  const title = sessions.find((s) => s.id === sessionId)?.title || "Chat";

  if (!sessionId) return <p className="p-4 text-sm text-muted-foreground">Open a chat’s browser from the chat page.</p>;
  return (
    <main className="flex min-h-0 flex-1 flex-col gap-2 p-3">
      <div className="flex items-center justify-between gap-3">
        <h1 className="truncate text-sm font-medium">{title}</h1>
        {takeover && (
          <Button
            size="sm"
            disabled={deciding}
            onClick={async () => {
              setDeciding(true);
              await decideApproval(sessionId, takeover.approvalId, "approve");
              setDeciding(false);
            }}
          >
            I’m done
          </Button>
        )}
      </div>
      <BrowserTakeoverPanel sessionId={sessionId} interactive={!!takeover} size="window" />
    </main>
  );
}
