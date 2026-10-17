import { Suspense, lazy, type ReactNode } from "react";
import { cn } from "../../lib/cn.ts";
import type { Artifact } from "../../lib/artifacts.ts";
import { ArtifactsPanel } from "../../components/chat/ArtifactsPanel.tsx";
import { FilesPanel } from "../../components/FilesPanel.tsx";
import { SectionLabel } from "../../components/SectionLabel.tsx";
import { Skeleton } from "../../components/ui/skeleton.tsx";
import { BrowserTakeoverPanel } from "./BrowserTakeoverPanel.tsx";
import type { Panel } from "./ChatHeader.tsx";

// Loaded when the terminal first opens: xterm is a large dependency most chats never use.
const TerminalPanel = lazy(() => import("../../components/TerminalPanel.tsx").then((m) => ({ default: m.TerminalPanel })));

/** Whether any panel is showing, so the caller can skip rendering the container. */
export const anyPanelOpen = (open: Record<Panel, boolean>) => Object.values(open).some(Boolean);

/** The open panels, as a band above the transcript or a column beside it. */
export function ChatPanels({
  sessionId,
  projectId,
  open,
  side,
  takeover,
  artifacts,
  filesRefreshKey,
  onOpenArtifact,
  onCloseTerminal,
}: {
  sessionId: string;
  projectId: string | null;
  open: Record<Panel, boolean>;
  side: boolean;
  takeover: boolean;
  artifacts: Artifact[];
  filesRefreshKey?: unknown;
  onOpenArtifact: (id: string) => void;
  onCloseTerminal: () => void;
}) {
  const count = Object.values(open).filter(Boolean).length;
  // Several open panels share one scroll area, so each gets a divider and a label.
  const section = (panel: Panel, label: string, body: ReactNode) =>
    open[panel] && (
      <section className="pb-1">
        {count > 1 && <SectionLabel className="px-3 pt-3">{label}</SectionLabel>}
        {body}
      </section>
    );
  return (
    <div className={cn("divide-y overflow-y-auto bg-card/40", side ? "h-full w-[min(26rem,32vw)] min-w-80 shrink-0 border-l" : "max-h-[45vh] shrink-0 border-b")}>
      {section("browser", "Browser", <div className="p-3"><BrowserTakeoverPanel sessionId={sessionId} interactive={takeover} /></div>)}
      {section("files", "Files", <FilesPanel sessionId={sessionId} projectId={projectId} refreshKey={filesRefreshKey} />)}
      {section("artifacts", "Artifacts", <ArtifactsPanel sessionId={sessionId} artifacts={artifacts} onOpen={onOpenArtifact} />)}
      {section(
        "terminal",
        "Terminal",
        <div className="p-3">
          <Suspense fallback={<Skeleton className="h-40 w-full" />}>
            <TerminalPanel sessionId={sessionId} onClose={onCloseTerminal} />
          </Suspense>
        </div>,
      )}
    </div>
  );
}
