import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { toast } from "sonner";
import { Archive, ArchiveRestore, ChevronDown, ChevronRight, Clock, FolderInput, FolderPlus, MoreHorizontal, Plus, Trash2 } from "lucide-react";
import type { Project, Session } from "@cortex/shared";
import { api, extractError } from "../lib/api.ts";
import { archiveChat, moveChat } from "../lib/chatActions.ts";
import { cn } from "../lib/cn.ts";
import { groupChats, type ChatGroup } from "../lib/groupChats.ts";
import { invalidateSessions } from "../lib/sessions.ts";
import { DeleteChatDialog } from "../features/chat/DeleteChatDialog.tsx";
import { StatusDot } from "./StatusDot.tsx";
import { Button } from "./ui/button.tsx";
import { Input } from "./ui/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover.tsx";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog.tsx";

const DRAG_TYPE = "application/x-cortex-chat";

function ChatRow({ chat, projects, active, onNavigate }: { chat: Session; projects: Project[]; active: boolean; onNavigate: () => void }) {
  const [menu, setMenu] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const navigate = useNavigate();
  const targets = projects.filter((p) => !p.archived && p.id !== chat.projectId);
  return (
    <li
      draggable
      onDragStart={(e) => e.dataTransfer.setData(DRAG_TYPE, chat.id)}
      className={cn("group relative flex items-center rounded-lg", active ? "bg-muted" : "hover:bg-muted/60", chat.archived && "opacity-60")}
    >
      <Link
        to={`/?session=${chat.id}`}
        onClick={onNavigate}
        aria-current={active ? "page" : undefined}
        className="focus-ring flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2.5 py-2"
      >
        <StatusDot status={chat.status} />
        <span className="min-w-0 flex-1 truncate text-sm">{chat.title || "New chat"}</span>
        {chat.trigger !== "chat" && <Clock className="size-3 shrink-0 text-muted-foreground" aria-label="Started by a schedule" />}
      </Link>
      <Popover open={menu} onOpenChange={setMenu}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`Actions for ${chat.title || "New chat"}`}
            className="focus-ring mr-1 rounded p-1 text-muted-foreground opacity-100 hover:bg-background hover:text-foreground sm:opacity-0 sm:group-hover:opacity-100 data-[state=open]:opacity-100"
          >
            <MoreHorizontal className="size-4" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-56 p-1">
          <p className="flex items-center gap-1.5 px-2 py-1.5 text-xs font-medium text-muted-foreground">
            <FolderInput className="size-3.5" /> Move to project
          </p>
          <div className="max-h-48 overflow-y-auto">
            {targets.map((p) => (
              <MenuButton
                key={p.id}
                onClick={() => {
                  setMenu(false);
                  void moveChat(chat.id, p.id);
                }}
              >
                {p.name}
              </MenuButton>
            ))}
            {chat.projectId && (
              <MenuButton
                onClick={() => {
                  setMenu(false);
                  void moveChat(chat.id, null);
                }}
              >
                No project
              </MenuButton>
            )}
            {targets.length === 0 && !chat.projectId && <p className="px-2 py-1.5 text-xs text-muted-foreground">No projects yet.</p>}
          </div>
          <div className="my-1 border-t" />
          <MenuButton
            onClick={() => {
              setMenu(false);
              void archiveChat(chat.id, !chat.archived);
            }}
          >
            {chat.archived ? <ArchiveRestore className="size-3.5" /> : <Archive className="size-3.5" />}
            {chat.archived ? "Restore" : "Archive"}
          </MenuButton>
          <MenuButton
            onClick={() => {
              setMenu(false);
              setDeleting(true);
            }}
          >
            <Trash2 className="size-3.5" />
            Delete
          </MenuButton>
        </PopoverContent>
      </Popover>
      <DeleteChatDialog chatId={deleting ? chat.id : null} title={chat.title ?? ""} onClose={() => setDeleting(false)} onDeleted={() => active && navigate("/", { replace: true })} />
    </li>
  );
}

function MenuButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="focus-ring flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted">
      {children}
    </button>
  );
}

function Group({ group, projects, currentId, onNavigate }: { group: ChatGroup; projects: Project[]; currentId: string | null; onNavigate: () => void }) {
  const [open, setOpen] = useState(true);
  const [over, setOver] = useState(false);
  const label = group.project?.name ?? "No project";
  return (
    <section
      aria-label={label}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(DRAG_TYPE)) {
          e.preventDefault();
          setOver(true);
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const id = e.dataTransfer.getData(DRAG_TYPE);
        if (id) void moveChat(id, group.project?.id ?? null);
      }}
      className={cn("rounded-lg transition-colors", over && "bg-primary/10 ring-2 ring-primary/40")}
    >
      <div className="sticky top-0 z-[1] flex items-center gap-1 bg-card px-1 py-0.5">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-label={`${open ? "Collapse" : "Expand"} ${label}`}
          className="focus-ring rounded p-1 text-muted-foreground hover:text-foreground"
        >
          {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </button>
        {group.project ? (
          <Link
            to={`/projects/${group.project.id}`}
            onClick={onNavigate}
            className="focus-ring min-w-0 flex-1 truncate rounded text-xs font-semibold tracking-wide text-muted-foreground uppercase hover:text-foreground"
          >
            {label}
          </Link>
        ) : (
          <span className="min-w-0 flex-1 truncate text-xs font-semibold tracking-wide text-muted-foreground uppercase">{label}</span>
        )}
        <span className="rounded-full bg-muted px-1.5 text-[11px] text-muted-foreground tabular-nums">{group.chats.length}</span>
        {group.project && (
          <Link
            to={`/?project=${group.project.id}`}
            onClick={onNavigate}
            aria-label={`New chat in ${label}`}
            className="focus-ring rounded p-1 text-muted-foreground hover:text-foreground"
          >
            <Plus className="size-3.5" />
          </Link>
        )}
      </div>
      {open && (
        <ul className="stack gap-0.5 pt-0.5">
          {group.chats.map((c) => (
            <ChatRow key={c.id} chat={c} projects={projects} active={c.id === currentId} onNavigate={onNavigate} />
          ))}
          {group.chats.length === 0 && (
            <li className="px-3 py-1.5 text-xs text-muted-foreground">{group.project ? "Drop a chat here." : "Every chat is in a project."}</li>
          )}
        </ul>
      )}
    </section>
  );
}

function NewProjectDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  async function create() {
    setBusy(true);
    const res = await api.projects.$post({ json: { name } });
    setBusy(false);
    if (!res.ok) return void toast.error(await extractError(res, "Could not create the project"));
    setName("");
    invalidateSessions();
    onClose();
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <Input autoFocus placeholder="Project name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Project name" />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !name.trim()}>
              Create
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Chats grouped by project, then the ones on their own. Drag a chat onto a project to move it. */
export function ChatSidebar({
  sessions,
  projects,
  currentId,
  onNavigate,
  onNewChat,
}: {
  sessions: Session[];
  projects: Project[];
  currentId: string | null;
  onNavigate: () => void;
  onNewChat: () => void;
}) {
  const [showArchived, setShowArchived] = useState(false);
  const [showScheduled, setShowScheduled] = useState(false);
  const [creating, setCreating] = useState(false);
  const grouped = useMemo(() => groupChats(sessions, projects, { showArchived }), [sessions, projects, showArchived]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex items-center gap-2 px-1">
        <Button className="flex-1 gap-1.5" size="sm" onClick={onNewChat}>
          <Plus /> New chat
        </Button>
        <Button variant="outline" size="sm" aria-label="New project" title="New project" className="h-8 w-8 px-0" onClick={() => setCreating(true)}>
          <FolderPlus />
        </Button>
      </div>
      <nav aria-label="Chats" className="stack min-h-0 flex-1 content-start gap-3 overflow-y-auto pb-4">
        {grouped.groups.map((g) => (
          <Group key={g.key} group={g} projects={projects} currentId={currentId} onNavigate={onNavigate} />
        ))}
        {grouped.scheduled.length > 0 && (
          <section aria-label="Scheduled runs">
            <button
              type="button"
              onClick={() => setShowScheduled(!showScheduled)}
              aria-expanded={showScheduled}
              className="focus-ring flex w-full items-center gap-1 rounded px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase hover:text-foreground"
            >
              {showScheduled ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
              Scheduled runs
              <span className="ml-auto rounded-full bg-muted px-1.5 text-[11px] font-normal tabular-nums">{grouped.scheduled.length}</span>
            </button>
            {showScheduled && (
              <ul className="stack gap-0.5 pt-0.5">
                {grouped.scheduled.map((c) => (
                  <ChatRow key={c.id} chat={c} projects={projects} active={c.id === currentId} onNavigate={onNavigate} />
                ))}
              </ul>
            )}
          </section>
        )}
      </nav>
      {grouped.archivedCount > 0 && (
        <button
          type="button"
          onClick={() => setShowArchived(!showArchived)}
          aria-pressed={showArchived}
          className="focus-ring rounded px-2 py-1 text-left text-xs text-muted-foreground hover:text-foreground"
        >
          {showArchived ? "Hide" : "Show"} archived ({grouped.archivedCount})
        </button>
      )}
      <NewProjectDialog open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}
