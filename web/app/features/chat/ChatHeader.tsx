import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { Archive, ArchiveRestore, ChevronRight, Eye, FolderOpen, PanelRight, LayoutPanelTop, Menu, MoreHorizontal, SquareTerminal, Trash2, type LucideIcon } from "lucide-react";
import type { ChatView, Project, Session } from "@cortex/shared";
import { archiveChat } from "../../lib/chatActions.ts";
import { cn } from "../../lib/cn.ts";
import { statusLook } from "../../lib/status.ts";
import { Dot } from "../../components/Dot.tsx";
import { StatusDot } from "../../components/StatusDot.tsx";
import { Button } from "../../components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.tsx";
import type { Dock } from "../../lib/usePanelDock.ts";
import { DeleteChatDialog } from "./DeleteChatDialog.tsx";
import { TitleEditor } from "./TitleEditor.tsx";

export type Panel = "files" | "artifacts" | "terminal" | "browser";

function PanelButton({ icon: Icon, label, active, count, onClick }: { icon: LucideIcon; label: string; active: boolean; count?: number; onClick: () => void }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn("h-8 gap-1 px-2", active ? "bg-muted text-foreground" : "text-muted-foreground")}
      aria-label={label}
      title={label}
      aria-pressed={active}
      onClick={onClick}
    >
      <Icon className="size-4" />
      {!!count && <span className="text-xs tabular-nums">{count}</span>}
    </Button>
  );
}

/** One row: the chat's place (project, title), its state, and the panels and actions. Settings live under the message box. */
export function ChatHeader({
  session,
  view,
  connected,
  projects,
  open,
  available,
  artifactCount,
  onToggle,
  onOpenSidebar,
  dock,
  onDock,
}: {
  session: Session | null;
  view: ChatView | null;
  connected: boolean;
  projects: Project[];
  open: Record<Panel, boolean>;
  available: Record<Panel, boolean>;
  artifactCount: number;
  onToggle: (panel: Panel) => void;
  onOpenSidebar: () => void;
  dock: Dock;
  onDock: (dock: Dock) => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const navigate = useNavigate();
  const look = statusLook(view?.status ?? session?.status ?? "IDLE");
  const project = session?.projectId ? projects.find((p) => p.id === session.projectId) : undefined;

  return (
    <header className="sticky top-0 z-10 flex h-12 items-center gap-1 border-b bg-background/90 px-2 backdrop-blur sm:px-4">
      <Button variant="ghost" size="sm" className="h-8 w-8 shrink-0 px-0 md:hidden" aria-label="Open chats" onClick={onOpenSidebar}>
        <Menu />
      </Button>
      <nav aria-label="Chat" className="flex min-w-0 flex-1 items-center gap-1">
        {project && (
          <>
            <Link
              to={`/projects/${project.id}`}
              className="focus-ring max-w-[35%] shrink-0 truncate rounded px-1 text-sm text-muted-foreground hover:text-foreground"
            >
              {project.name}
            </Link>
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          </>
        )}
        {session ? <TitleEditor session={session} /> : <span className="px-1 text-sm font-medium">New chat</span>}
        <span className="ml-1 flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          <StatusDot status={view?.status ?? session?.status ?? "IDLE"} />
          <span className="hidden sm:inline">{look.label}</span>
        </span>
        {!connected && (
          <span className="ml-1 flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
            <Dot color="bg-warning" pulse label="Reconnecting" />
            <span className="hidden sm:inline">Reconnecting</span>
          </span>
        )}
      </nav>
      {session && (
        <div className="flex shrink-0 items-center gap-0.5">
          {available.files && <PanelButton icon={FolderOpen} label="Files" active={open.files} onClick={() => onToggle("files")} />}
          {available.artifacts && <PanelButton icon={LayoutPanelTop} label="Artifacts" active={open.artifacts} count={artifactCount} onClick={() => onToggle("artifacts")} />}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="h-8 w-8 px-0 text-muted-foreground" aria-label="More">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {available.terminal && (
                <DropdownMenuCheckboxItem checked={open.terminal} onCheckedChange={() => onToggle("terminal")}>
                  <SquareTerminal className="size-3.5" /> Terminal
                </DropdownMenuCheckboxItem>
              )}
              {available.browser && (
                <DropdownMenuCheckboxItem checked={open.browser} onCheckedChange={() => onToggle("browser")}>
                  <Eye className="size-3.5" /> Browser
                </DropdownMenuCheckboxItem>
              )}
              <DropdownMenuCheckboxItem className="max-xl:hidden" checked={dock === "side"} onCheckedChange={(on) => onDock(on ? "side" : "top")}>
                <PanelRight className="size-3.5" /> Panels in sidebar
              </DropdownMenuCheckboxItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void archiveChat(session.id, !session.archived)}>
                {session.archived ? <ArchiveRestore className="size-3.5" /> : <Archive className="size-3.5" />}
                {session.archived ? "Restore chat" : "Archive chat"}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setDeleting(true)}>
                <Trash2 className="size-3.5" /> Delete chat
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
      <DeleteChatDialog chatId={deleting && session ? session.id : null} title={session?.title ?? ""} onClose={() => setDeleting(false)} onDeleted={() => navigate("/", { replace: true })} />
    </header>
  );
}
