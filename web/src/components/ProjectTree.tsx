// Projects with their tasks beneath, the latest in use first, child tasks indented under their parent; create, rename, set defaults and delete.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useMatch } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { cn } from "../lib/cn.ts";
import { Check, Cpu, FolderPlus, Pencil, Plus, Trash2 } from "lucide-react";
import { Chevron } from "./Fold.tsx";
import { STORED, useStored } from "../lib/stored.ts";
import { newTaskLink } from "../lib/nav.ts";
import { ProjectModel } from "./ProjectModel.tsx";
import { UNCATEGORIZED, MAX_PROJECT_NAME, runState, type Mode, type ProjectSummary, type TaskSummary } from "@cortex/shared";
import { api, loadError } from "../lib/api.ts";
import { byActivity, childActive, ownershipPath, taskTitle, useProjects, useTasks, useWaiting } from "../lib/ownership.ts";
import type { Selection } from "../lib/selection.ts";
import { SelectRow } from "./SelectionBar.tsx";
import { StatusGlyph, UnseenDot } from "./Status.tsx";
import { ChildTasks } from "./ChildTasks.tsx";
import { NameDialog } from "./NameDialog.tsx";
import { NewProject } from "./NewProject.tsx";
import { useToast } from "./Toaster.tsx";
import { DeleteConfirm } from "./DeleteConfirm.tsx";
import { MenuButton, MenuGroupLabel, MenuItem, MenuSeparator, menuDanger, menuItem } from "./Menu.tsx";
import { Checkbox, FormError, IconButton, iconClass } from "./Form.tsx";
import { MODES } from "./ModeSwitch.tsx";

/** In select mode the row is picked instead of opened; `implied`: its project is picked, and it goes with it. */
function TaskRow({ task: t, child = false, selection, implied }: { task: Pick<TaskSummary, "id" | "title" | "status" | "unseen">; child?: boolean; selection?: Selection; implied?: boolean }) {
  const look = (on: boolean) => cn("press flex min-h-[var(--row)] items-center gap-2 rounded-1 px-3 py-1 text-3", child && "pl-8", on ? "bg-ink-wash text-ink" : "text-ink-2");
  const shown = (open = false) => (
    <>
      <StatusGlyph state={runState(t.status)} className="shrink-0" />
      <span className="min-w-0 flex-1 truncate">{taskTitle(t)}</span>
      {/* The open task is being read. */}
      {t.unseen !== null && !open && <UnseenDot />}
    </>
  );
  if (selection?.on)
    return (
      <SelectRow selection={selection} id={t.id} name={taskTitle(t)} implied={implied} className={look(implied || selection.has(t.id))}>
        {shown()}
      </SelectRow>
    );
  return (
    <NavLink to={`/t/${t.id}`} className={({ isActive }) => look(isActive)}>
      {({ isActive }) => shown(isActive)}
    </NavLink>
  );
}

/** `title`: its heading. `aside`: a control before its own. `focused`: the project opened from search, unfolded and scrolled into view. */
function ProjectSection({
  project: p,
  title,
  aside,
  tasks,
  projects,
  focused = false,
  selection,
}: {
  project: ProjectSummary;
  title: string;
  aside?: ReactNode;
  tasks: TaskSummary[];
  projects: ProjectSummary[];
  focused?: boolean;
  selection?: Selection;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const list = useId();
  const setMode = useMutation({
    mutationFn: async (m: Mode) => {
      await api.setProjectMode(p.id, m);
      await qc.invalidateQueries({ queryKey: ["projects"] });
    },
    onError: toast.failed("Could not change the default mode"),
  });
  const [dialog, setDialog] = useState<"rename" | "model" | "delete" | null>(null);
  const close = (o: boolean) => !o && setDialog(null);
  const [folded, setFolded] = useStored(STORED.foldedProjects);
  const open = !folded.includes(p.id);
  const mine = tasks.filter((t) => t.projectId === p.id);
  const top = mine.filter((t) => !t.parentId);
  const openTask = useMatch("/t/:taskId")?.params.taskId;
  const waiting = useWaiting();
  const picking = !!selection?.on;
  const picked = !!selection?.has(p.id);
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!focused) return;
    setFolded((f) => (f.includes(p.id) ? f.filter((id) => id !== p.id) : f));
    section.current?.scrollIntoView({ block: "start" });
  }, [focused, p.id, setFolded]);
  return (
    <section ref={section} aria-label={title} className="mt-2 scroll-mt-4">
      <div className="group flex h-8 items-center gap-1 pr-1 pl-3">
        {picking && p.id !== UNCATEGORIZED && (
          <Checkbox
            label={`Select ${p.name} and its tasks`}
            checked={picked}
            // Its tasks go with it, so none is counted twice.
            onChange={() => (picked ? selection.toggle(p.id) : selection.set([...[...selection.ids].filter((id) => !top.some((t) => t.id === id)), p.id]))}
          />
        )}
        <h2 className="min-w-0 flex-1">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={list}
            onClick={() => setFolded((f) => (open ? [...f, p.id] : f.filter((id) => id !== p.id)))}
            className="press -ml-1.5 flex h-7 pointer-coarse:h-8 max-w-full items-center gap-1 rounded-1 px-1.5 text-2 font-medium text-ink-3"
          >
            <Chevron open={open} size={12} />
            <span className="truncate">{title}</span>
            {!open && top.length > 0 && <span className="shrink-0 tabular-nums">· {top.length}</span>}
          </button>
        </h2>
        {!picking && (
          <>
            {aside}
            <Link {...newTaskLink(p.id)} aria-label={`New task in ${p.name}`} title="New task" className={iconClass("sm")}>
              <Plus size={14} strokeWidth={1.75} aria-hidden />
            </Link>
            <MenuButton label={`${title} menu`} size="sm">
              <MenuGroupLabel>New tasks start in</MenuGroupLabel>
              {MODES.map((m) => (
                <MenuItem key={m.value} className={menuItem} disabled={setMode.isPending} onClick={() => setMode.mutate(m.value)}>
                  <span className="inline-flex size-4 items-center justify-center">{p.mode === m.value && <Check size={14} strokeWidth={1.75} aria-hidden />}</span>
                  {m.label}
                </MenuItem>
              ))}
              <MenuSeparator />
              <MenuItem className={menuItem} onClick={() => setDialog("model")}>
                <Cpu size={16} strokeWidth={1.75} aria-hidden /> Default model
              </MenuItem>
              {p.id !== UNCATEGORIZED && (
                <>
                  <MenuSeparator />
                  <MenuItem className={menuItem} onClick={() => setDialog("rename")}>
                    <Pencil size={16} strokeWidth={1.75} aria-hidden /> Rename
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem className={menuDanger} onClick={() => setDialog("delete")}>
                    <Trash2 size={16} strokeWidth={1.75} aria-hidden /> Delete
                  </MenuItem>
                </>
              )}
            </MenuButton>
          </>
        )}
      </div>
      <div id={list} hidden={!open}>
        {top.length === 0 && <p className="px-3 pb-1 text-2 text-ink-3">No tasks.</p>}
        {top.map((t) => (
          <div key={t.id}>
            <TaskRow task={t} selection={selection} implied={picked} />
            {!picking && (
              <ChildTasks
                tasks={mine.filter((c) => c.parentId === t.id)}
                active={(c) => childActive(c, waiting) || c.id === openTask}
                row={(c) => <TaskRow key={c.id} task={c} child />}
                className="pl-11"
              />
            )}
          </div>
        ))}
      </div>
      {dialog === "rename" && (
        <NameDialog
          onOpenChange={close}
          title="Rename project"
          label="Project name"
          initial={p.name}
          action="Rename"
          maxLength={MAX_PROJECT_NAME}
          onSave={async (name) => {
            await api.renameProject(p.id, name);
            await qc.invalidateQueries({ queryKey: ["projects"] });
          }}
        />
      )}
      {dialog === "model" && <ProjectModel project={p} onOpenChange={close} />}
      {p.id !== UNCATEGORIZED && <DeleteConfirm what={{ projects: [p.id] }} path={ownershipPath(projects, tasks, { projectId: p.id })} open={dialog === "delete"} onOpenChange={close} />}
    </section>
  );
}

/** Every project, by latest use; Uncategorized alone needs no projects heading. `focus`: a project to unfold and scroll to. */
export function ProjectTree({ className, focus, selection }: { className?: string; focus?: string | null; selection?: Selection }) {
  const projects = useProjects();
  const tasks = useTasks();
  const [creating, setCreating] = useState(false);
  const error = loadError(projects) ?? loadError(tasks);
  const all = projects.data ?? [];
  const grouped = all.some((p) => p.id !== UNCATEGORIZED);
  const add = <IconButton icon={FolderPlus} label="New project" size="sm" onClick={() => setCreating(true)} />;
  const section = (p: ProjectSummary, o: { title: string; aside?: ReactNode }) => (
    <ProjectSection key={p.id} project={p} {...o} tasks={tasks.data ?? []} projects={all} focused={p.id === focus} selection={selection} />
  );
  return (
    <nav aria-label="Projects and tasks" className={cn("flex flex-col", className)}>
      {creating && <NewProject onOpenChange={setCreating} />}
      <FormError error={error} className="px-3 py-2" />
      {grouped && (
        <div className="flex h-8 items-center pr-1 pl-3">
          <span className="flex-1 text-2 font-medium text-ink-3">Projects</span>
          {add}
        </div>
      )}
      {/* The order comes from the tasks, so it waits for them. */}
      {(tasks.data || tasks.error) && byActivity(all, tasks.data ?? []).map((p) => section(p, grouped ? { title: p.name } : { title: "Tasks", aside: add }))}
    </nav>
  );
}
