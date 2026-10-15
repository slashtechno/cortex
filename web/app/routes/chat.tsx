import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";
import { MessageSquare } from "lucide-react";
import { api, extractError, errorMessage } from "../lib/api.ts";
import { APP_NAME } from "../lib/appName.ts";
import { chatOrder, groupChats } from "../lib/groupChats.ts";
import { createChat, decideApproval, resumeChat, setChatMode, stopChat, type ChatDraft } from "../lib/chatActions.ts";
import { invalidateSessions, useProjects, useSessions } from "../lib/sessions.ts";
import { useShortcuts } from "../lib/shortcuts.ts";
import { useChatView } from "../lib/useChatView.ts";
import { useStickToBottom } from "../lib/useStickToBottom.ts";
import { ChatSidebar } from "../components/ChatSidebar.tsx";
import { Composer } from "../components/Composer.tsx";
import { artifactsIn } from "../lib/artifacts.ts";
import { FilesPanel } from "../components/FilesPanel.tsx";
import { BrowserTakeoverPanel } from "../features/chat/BrowserTakeoverPanel.tsx";
import { browserActivity } from "../features/chat/browser.ts";
import { ChatHeader, type Panel } from "../features/chat/ChatHeader.tsx";
import { ChatToolbar } from "../features/chat/ChatToolbar.tsx";
import { ShortcutsDialog } from "../components/ShortcutsDialog.tsx";
import { ArtifactViewer } from "../components/chat/ArtifactViewer.tsx";
import { ArtifactsPanel } from "../components/chat/ArtifactsPanel.tsx";
import { PendingApprovals, Transcript } from "../components/chat/Transcript.tsx";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "../components/ui/sheet.tsx";
import { Skeleton } from "../components/ui/skeleton.tsx";

// Loaded when the terminal first opens: xterm is a large dependency most chats never use.
const TerminalPanel = lazy(() => import("../components/TerminalPanel.tsx").then((m) => ({ default: m.TerminalPanel })));

const NO_PANELS: Record<Panel, boolean> = { files: false, artifacts: false, terminal: false, browser: false };

export default function Chat() {
  // The chat id lives in the URL so a reload reattaches to the same chat.
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const sessionId = params.get("session");
  const projectParam = params.get("project");

  const [sessions] = useSessions();
  const [projects] = useProjects();
  const session = useMemo(() => sessions.find((s) => s.id === sessionId) ?? null, [sessions, sessionId]);
  const { view, connected } = useChatView(sessionId);

  const [panels, setPanels] = useState(NO_PANELS);
  const [viewing, setViewing] = useState<string | null>(null);
  useEffect(() => setViewing(null), [sessionId]);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [draft, setDraft] = useState<ChatDraft | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const { scrollRef, onScroll } = useStickToBottom(sessionId, view?.items);

  const status = view?.status ?? session?.status ?? "IDLE";
  const running = status === "RUNNING" || status === "WAITING_FOR_CONFIRMATION";
  const items = view?.items ?? [];
  const { used: usedBrowser, takeover: takeoverApproval } = browserActivity(items);
  const takeover = !!takeoverApproval;
  const artifacts = useMemo(() => artifactsIn(items), [items]);
  const available: Record<Panel, boolean> = { files: !!sessionId, artifacts: artifacts.length > 0, terminal: !!sessionId, browser: !!sessionId && (usedBrowser || takeover) };
  const openPanels: Record<Panel, boolean> = { ...panels, artifacts: panels.artifacts && available.artifacts, browser: panels.browser || takeover };

  const grouped = useMemo(() => groupChats(sessions, projects, { showArchived: false }), [sessions, projects]);

  // A new chat starts from the defaults and whatever the header changed before the first message.
  useEffect(() => {
    if (sessionId) return setDraft(null);
    let cancelled = false;
    api.sessions.defaults
      .$get()
      .then(async (r) => {
        if (r.ok && !cancelled) setDraft({ ...(await r.json()), realBrowserEnabled: false });
      })
      .catch(() => {
        // Offline: the chat is created with the server's defaults.
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  async function ensureSession(): Promise<string> {
    if (sessionId) return sessionId;
    const created = await createChat({ projectId: projectParam, draft: draft ?? undefined });
    if (!created) throw new Error("could not start a chat");
    setParams({ session: created.id }, { replace: true });
    return created.id;
  }

  async function send(text: string, attachments: string[], requestId: string): Promise<boolean> {
    try {
      const id = await ensureSession();
      const res = await api.sessions[":id"].messages.$post({ param: { id }, json: { text, requestId, attachments } });
      if (!res.ok) {
        toast.error(await extractError(res, "Could not send the message"));
        return false;
      }
      invalidateSessions();
      return true;
    } catch (err) {
      toast.error(`Could not send the message: ${errorMessage(err)}`);
      return false;
    }
  }

  async function decide(approvalId: string, answer: "approve" | "reject") {
    if (!sessionId) return;
    setDeciding(true);
    await decideApproval(sessionId, approvalId, answer);
    setDeciding(false);
  }

  function neighbour(step: 1 | -1) {
    const order = chatOrder(grouped);
    if (order.length === 0) return;
    const at = order.findIndex((s) => s.id === sessionId);
    const next = order[(at + step + order.length) % order.length]!;
    navigate(`/?session=${next.id}`);
  }

  useShortcuts((action) => {
    if (action === "help") setHelpOpen(true);
    else if (action === "newChat") navigate("/");
    else if (action === "focusComposer") inputRef.current?.focus();
    else if (action === "stop") {
      if (sessionId && running) void stopChat(sessionId);
    } else if (action === "toggleMode") {
      if (session) void setChatMode(session.id, session.mode === "strict" ? "auto" : "strict");
    } else neighbour(action === "nextChat" ? 1 : -1);
  });

  const sidebar = (
    <ChatSidebar
      sessions={sessions}
      projects={projects}
      currentId={sessionId}
      onNavigate={() => setSheetOpen(false)}
      onNewChat={() => {
        setSheetOpen(false);
        navigate("/");
      }}
    />
  );
  const project = projects.find((p) => p.id === (session?.projectId ?? projectParam));

  return (
    <div className="flex h-full min-h-0">
      <aside className="hidden w-72 shrink-0 border-r bg-card/40 p-3 md:block">{sidebar}</aside>
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent side="left" className="w-80 max-w-[85vw] gap-2 p-3">
          <SheetHeader className="p-1">
            <SheetTitle>Chats</SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1">{sidebar}</div>
        </SheetContent>
      </Sheet>

      <section className="flex min-w-0 flex-1 flex-col" aria-label="Chat">
        <ChatHeader
          session={session}
          view={view}
          connected={connected}
          projects={projects}
          open={openPanels}
          available={available}
          artifactCount={artifacts.length}
          onToggle={(p) => setPanels((cur) => ({ ...cur, [p]: !openPanels[p] }))}
          onOpenSidebar={() => setSheetOpen(true)}
        />

        {sessionId && (openPanels.files || openPanels.artifacts || openPanels.terminal || (openPanels.browser && available.browser)) && (
          <div className="max-h-[45vh] shrink-0 overflow-y-auto border-b bg-card/40">
            {openPanels.browser && available.browser && (
              <div className="p-3">
                <BrowserTakeoverPanel sessionId={sessionId} interactive={takeover} />
              </div>
            )}
            {openPanels.files && <FilesPanel sessionId={sessionId} projectId={session?.projectId ?? null} refreshKey={view?.status} />}
            {openPanels.artifacts && <ArtifactsPanel sessionId={sessionId} artifacts={artifacts} onOpen={setViewing} />}
            {openPanels.terminal && (
              <div className="p-3">
                <Suspense fallback={<Skeleton className="h-40 w-full" />}>
                  <TerminalPanel sessionId={sessionId} onClose={() => setPanels((cur) => ({ ...cur, terminal: false }))} />
                </Suspense>
              </div>
            )}
          </div>
        )}

        <div ref={scrollRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
          {sessionId && view ? (
            <>
              <Transcript sessionId={sessionId} items={items} running={status === "RUNNING"} rewindable={!running} onResume={() => void resumeChat(sessionId)} onOpenArtifact={setViewing} />
              {status === "RUNNING" && !items.some((i) => (i.kind === "assistant" || i.kind === "reasoning") && i.streaming) && (
                <p className="mx-auto max-w-3xl px-4 pb-4 text-xs text-muted-foreground" aria-live="polite">
                  Working…
                </p>
              )}
            </>
          ) : sessionId ? (
            <div className="mx-auto grid max-w-3xl gap-3 px-4 py-6">
              <Skeleton className="h-8 w-2/3" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : (
            <div className="grid h-full place-items-center px-4">
              <div className="grid max-w-sm justify-items-center gap-2 text-center">
                <MessageSquare className="size-8 text-muted-foreground" />
                <h1 className="text-lg font-semibold tracking-tight">{project ? project.name : APP_NAME}</h1>
                <p className="text-sm text-muted-foreground">
                  {project
                    ? "A new chat in this project works in its own folder and can read the project's shared files."
                    : "Ask for something to be done. Files, commands and connections are all within its reach."}
                </p>
              </div>
            </div>
          )}
        </div>

        <PendingApprovals items={items} busy={deciding} onDecide={decide} />

        <Composer
          sessionId={sessionId}
          ensureSession={ensureSession}
          running={running}
          queued={view?.queued ?? []}
          inputRef={inputRef}
          toolbar={
            <ChatToolbar
              session={session}
              draft={draft}
              onDraft={(patch) => setDraft((cur) => (cur ? { ...cur, ...patch } : cur))}
              view={view}
              working={running}
            />
          }
          onSend={send}
          onStop={() => sessionId && void stopChat(sessionId)}
        />
      </section>
      {sessionId && <ArtifactViewer sessionId={sessionId} artifact={artifacts.find((a) => a.id === viewing) ?? null} onClose={() => setViewing(null)} />}
      <ShortcutsDialog open={helpOpen} onOpenChange={setHelpOpen} />
    </div>
  );
}
