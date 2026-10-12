import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { toast } from "sonner";
import { Archive, ArchiveRestore, ChevronLeft, MessageSquarePlus, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { api, extractError } from "../lib/api.ts";
import { createChat, deleteProject } from "../lib/chatActions.ts";
import { onEnter } from "../lib/keys.ts";
import { invalidateSessions, useProjects, useSessions } from "../lib/sessions.ts";
import { statusLook } from "../lib/status.ts";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { StatusDot } from "../components/StatusDot.tsx";
import { EmptyState } from "../components/EmptyState.tsx";
import { FilesBrowser } from "../components/FilesPanel.tsx";
import { PageHeader, PageShell } from "../components/PageShell.tsx";
import { Button } from "../components/ui/button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../components/ui/dropdown-menu.tsx";
import { Input } from "../components/ui/input.tsx";

/** One project: its shared files and its chats. */
export default function ProjectPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [projects] = useProjects();
  const [sessions] = useSessions();
  const project = projects.find((p) => p.id === id);
  const chats = sessions.filter((s) => s.projectId === id && !s.archived && s.trigger === "chat");
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [deleting, setDeleting] = useState<{ chats: number; jobs: number; notes: number; apps: number } | "loading" | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setName(project?.name ?? ""), [project?.name]);

  async function patch(json: { name?: string; archived?: boolean }) {
    const res = await api.projects[":id"].$patch({ param: { id }, json });
    if (!res.ok) toast.error(await extractError(res, "Could not update the project"));
    invalidateSessions();
  }

  async function askDelete() {
    setDeleting("loading");
    const res = await api.projects[":id"].impact.$get({ param: { id } }).catch(() => null);
    if (!res?.ok) {
      setDeleting(null);
      toast.error(res ? await extractError(res, "Could not check the project") : "Could not check the project");
      return;
    }
    setDeleting(await res.json());
  }

  async function confirmDelete() {
    setBusy(true);
    const ok = await deleteProject(id);
    setBusy(false);
    if (ok) {
      setDeleting(null);
      navigate("/", { replace: true });
    }
  }

  async function newChat() {
    const chat = await createChat({ projectId: id });
    if (chat) navigate(`/?session=${chat.id}`);
  }

  if (!project) {
    return (
      <PageShell>
        <EmptyState
          title="No such project"
          action={
            <Button asChild variant="outline">
              <Link to="/">Back to chats</Link>
            </Button>
          }
        >
          It may have been renamed or removed.
        </EmptyState>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <Link to="/" className="focus-ring flex w-fit items-center gap-1 rounded text-sm text-muted-foreground hover:text-foreground">
        <ChevronLeft className="size-4" /> Chats
      </Link>
      <PageHeader
        title={project.name}
        description={
          project.archived
            ? "Archived. Its chats and files are kept."
            : `${chats.length} ${chats.length === 1 ? "chat" : "chats"}. Every chat here can use the shared files.`
        }
        actions={
          <>
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-8 w-8 px-0" aria-label="More">
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setEditing(!editing)}>
                  <Pencil className="size-3.5" /> Rename
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void patch({ archived: !project.archived })}>
                  {project.archived ? <ArchiveRestore className="size-3.5" /> : <Archive className="size-3.5" />}
                  {project.archived ? "Restore" : "Archive"}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled={deleting === "loading"} onSelect={() => void askDelete()}>
                  <Trash2 className="size-3.5" /> Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button size="sm" className="gap-1.5" onClick={() => void newChat()}>
              <MessageSquarePlus className="size-3.5" /> New chat
            </Button>
          </>
        }
      />
      {editing && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void patch({ name }).then(() => setEditing(false));
          }}
        >
          <Input autoFocus aria-label="Project name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={onEnter(() => {})} />
          <Button type="submit" disabled={!name.trim()}>
            Save
          </Button>
        </form>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <section aria-labelledby="project-chats" className="grid content-start gap-2">
          <h2 id="project-chats" className="text-sm font-semibold">
            Chats
          </h2>
          {chats.length === 0 ? (
            <EmptyState
              title="No chats yet"
              action={
                <Button size="sm" onClick={() => void newChat()}>
                  Start one
                </Button>
              }
            >
              Chats you move here, or start here, appear in this list.
            </EmptyState>
          ) : (
            <ul className="grid divide-y rounded-xl border">
              {chats.map((c) => {
                const look = statusLook(c.status);
                return (
                  <li key={c.id}>
                    <Link to={`/?session=${c.id}`} className="focus-ring flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm hover:bg-muted/60">
                      <StatusDot status={c.status} />
                      <span className="min-w-0 flex-1 truncate">{c.title || "New chat"}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{look.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        <section aria-labelledby="project-files" className="grid content-start gap-2">
          <h2 id="project-files" className="text-sm font-semibold">
            Shared files
          </h2>
          <div className="rounded-xl border">
            <FilesBrowser owner={{ base: "projects", id }} scope="project" />
          </div>
        </section>
      </div>
      <ConfirmDialog
        open={typeof deleting === "object" && deleting !== null}
        title={`Delete "${project.name}"?`}
        description="The project, its chats, its scheduled jobs, its notes, its apps and its files are removed for good."
        confirmLabel="Delete project"
        busyLabel="Deleting…"
        destructive
        busy={busy}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleting(null)}
      >
        {typeof deleting === "object" && deleting !== null && (
          <ul className="list-disc pl-5">
            <li>{plural(deleting.chats, "chat")} (archived included)</li>
            <li>{plural(deleting.jobs, "scheduled job")}</li>
            <li>{plural(deleting.notes, "note")}</li>
            <li>{plural(deleting.apps, "app")} stored in the project folder</li>
          </ul>
        )}
      </ConfirmDialog>
    </PageShell>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
