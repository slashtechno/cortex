import { BrowserTakeoverPanel } from "../../components/BrowserTakeoverPanel.tsx";
import { FilesPanel } from "../../components/FilesPanel.tsx";
import { ProcessesPanel } from "../../components/ProcessesPanel.tsx";
import { TerminalPanel } from "../../components/TerminalPanel.tsx";
import type { Panel } from "./ChatHeaderActions.tsx";

/** The panels opened from the header toggles, stacked above the message list. */
export function ChatPanels({
  sessionId,
  open,
  available,
  filesRefreshKey,
  eventCount,
  browserInteractive,
  onCloseTerminal,
}: {
  sessionId: string;
  open: Record<Panel, boolean>;
  available: Record<Panel, boolean>;
  filesRefreshKey: number;
  eventCount: number;
  browserInteractive: boolean;
  onCloseTerminal: () => void;
}) {
  return (
    <>
      {open.browser && available.browser && (
        <div className="mb-3 shrink-0">
          <BrowserTakeoverPanel sessionId={sessionId} interactive={browserInteractive} />
        </div>
      )}
      {open.files && (
        <div className="mb-3 shrink-0 rounded-lg border border-border">
          <FilesPanel sessionId={sessionId} refreshKey={filesRefreshKey} />
        </div>
      )}
      {open.terminal && (
        <div className="mb-3 shrink-0">
          <TerminalPanel sessionId={sessionId} onClose={onCloseTerminal} />
        </div>
      )}
      {open.processes && (
        <div className="mb-3 shrink-0 rounded-lg border border-border">
          <ProcessesPanel sessionId={sessionId} refreshKey={eventCount} />
        </div>
      )}
    </>
  );
}
