import { Eye, FolderOpen, Square, SquareTerminal } from "lucide-react";
import { Button } from "../../components/ui/button.tsx";
import { ChatControls } from "../../components/ChatControls.tsx";
import type { SnapshotSession } from "../../lib/useSessionEvents.ts";

export type Panel = "browser" | "files" | "terminal" | "processes";

const PANEL_BUTTONS: { panel: Panel; icon: typeof Eye; show: string; hide: string }[] = [
  { panel: "browser", icon: Eye, show: "View browser", hide: "Hide browser" },
  { panel: "files", icon: FolderOpen, show: "Files", hide: "Hide files" },
  { panel: "terminal", icon: SquareTerminal, show: "Terminal", hide: "Hide terminal" },
  { panel: "processes", icon: Square, show: "Processes", hide: "Hide processes" },
];

/** Panel toggles plus the session's own controls, for an open chat. */
export function ChatHeaderActions({
  sessionId,
  session,
  available,
  open,
  onToggle,
  controlsInitialOpen,
  compacting,
  onCompactingChange,
}: {
  sessionId: string;
  session: SnapshotSession | null;
  /** Panels worth offering now (browser and processes only once the session has used them). */
  available: Record<Panel, boolean>;
  open: Record<Panel, boolean>;
  onToggle: (panel: Panel) => void;
  controlsInitialOpen: boolean;
  compacting: boolean;
  onCompactingChange: (compacting: boolean) => void;
}) {
  return (
    <>
      {PANEL_BUTTONS.filter((b) => available[b.panel]).map(({ panel, icon: Icon, show, hide }) => (
        <Button key={panel} size="sm" variant="outline" onClick={() => onToggle(panel)} className="gap-2">
          <Icon className="h-3.5 w-3.5" />
          {open[panel] ? hide : show}
        </Button>
      ))}
      {session && (
        <ChatControls
          sessionId={sessionId}
          session={session}
          initialOpen={controlsInitialOpen}
          compacting={compacting}
          onCompactingChange={onCompactingChange}
        />
      )}
    </>
  );
}
