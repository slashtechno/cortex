// Projects with their tasks beneath, child tasks indented under their parent; create and rename in place, delete with a confirmation.
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useMatch } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { cn } from "../lib/cn.ts";
import { Check, Cpu, FolderPlus, Pencil, Plus, Trash2 } from "lucide-react";
import { Chevron } from "./Fold.tsx";
import { STORED, useStored } from "../lib/stored.ts";
import { newTaskLink } from "../lib/nav.ts";
import { ProjectModel } from "./ProjectModel.tsx";
import { runState, STATE_WORD, type Mode } from "@cortex/shared";
import type { ProjectSummary, TaskSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { listed, ownershipPath, projectLabel, useNeeds, useProjects, useTasks } from "../lib/ownership.ts";
import { StatusGlyph } from "./Status.tsx";
import { InlineName } from "./InlineName.tsx";
import { useToast } from "./Toaster.tsx";
import { DeleteConfirm } from "./DeleteConfirm.tsx";
import { MenuButton, MenuGroupLabel, MenuItem, MenuSeparator, menuDanger, menuItem } from "./Menu.tsx";
import { errorText, FormError, iconClass } from "./Form.tsx";

/** One task in the list; a parked task says it is waiting under its title. */
function TaskRow({ task: t, child = false }: { task: Pick<TaskSummary, "id" | "title" | "status">; child?: boolean }) {
  const state = runState(t.status);
  return (
    <NavLink
      to={`/t/${t.id}`}
      className={({ isActive }) => cn("press flex min-h-[var(--row)] items-center gap-2 rounded-1 px-3 py-1 text-3", child && "pl-8", isActive ? "bg-ink-wash text-ink" : "text-ink-2")}
    >
      <StatusGlyph state={state} />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{t.title || "Untitled"}</span>
        {state === "waiting" && <span className="block text-1 text-signal-ink">{STATE_WORD.waiting}</span>}
      </span>
    </NavLink>
  );
}

/** `focused`: the project opened from search, unfolded and scrolled into view. */
function ProjectSection({ project: p, tasks, projects, focused = false }: { project: ProjectSummary; tasks: TaskSummary[]; projects: ProjectSummary[]; focused?: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [model, setModel] = useState(false);
  const [folded, setFolded] = useStored(STORED.foldedProjects);
  const open = !folded.includes(p.id);
  const mine = tasks.filter((t) => t.projectId === p.id && listed(t));
  const top = mine.filter((t) => !t.parentId);
  const needs = useNeeds();
  const openTask = useMatch("/t/:taskId")?.params.taskId;
  const waiting = new Set((needs.data?.tasks ?? []).map((w) => w.taskId));
  // A child shows while it runs or waits for the user, and all of a family's children show while the parent or one of them is open.
  const openFamily = tasks.find((t) => t.id === openTask)?.parentId ?? openTask;
  const shown = (c: TaskSummary) => ["running", "waiting"].includes(runState(c.status)) || waiting.has(c.id) || c.parentId === openFamily;
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!focused) return;
    setFolded((f) => (f.includes(p.id) ? f.filter((id) => id !== p.id) : f));
    section.current?.scrollIntoView({ block: "start" });
  }, [focused, p.id, setFolded]);
  return (
    <section ref={section} aria-label={p.name} className="mt-2 scroll-mt-4">
      {renaming ? (
        <InlineName
          label="Project name"
          initial={p.name}
          onSave={async (name) => {
            await api.renameProject(p.id, name);
            await qc.invalidateQueries({ queryKey: ["projects"] });
          }}
          onDone={() => setRenaming(false)}
        />
      ) : (
        <div className="group flex h-8 items-center gap-1 pr-1 pl-3">
          <h2 className="min-w-0 flex-1">
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setFolded((f) => (open ? [...f, p.id] : f.filter((id) => id !== p.id)))}
              className="press -ml-1.5 flex h-7 pointer-coarse:h-8 max-w-full items-center gap-1 rounded-1 px-1.5 text-2 font-medium text-ink-3"
            >
              <Chevron open={open} size={12} />
              <span className="truncate">{projectLabel(p)}</span>
              {!open && top.length > 0 && <span className="shrink-0 tabular-nums">· {top.length}</span>}
            </button>
          </h2>
          <Link {...newTaskLink(p.id)} aria-label={`New task in ${projectLabel(p)}`} title="New task" className={cn(iconClass("sm"), "text-ink-2")}>
            <Plus size={16} strokeWidth={1.75} aria-hidden />
          </Link>
          <MenuButton label={`${projectLabel(p)} menu`} size="sm">
            <MenuGroupLabel>New tasks start in</MenuGroupLabel>
            {(["strict", "auto"] as Mode[]).map((m) => (
              <MenuItem
                key={m}
                className={menuItem}
                onClick={async () => {
                  try {
                    await api.setProjectMode(p.id, m);
                    await qc.invalidateQueries({ queryKey: ["projects"] });
                  } catch (e) {
                    toast.add({ title: "Could not change the default mode", description: errorText(e), type: "error" });
                  }
                }}
              >
                <span className="inline-flex size-4 items-center justify-center">{p.mode === m && <Check size={14} strokeWidth={1.75} aria-hidden />}</span>
                {m === "strict" ? "Strict" : "Auto"}
              </MenuItem>
            ))}
            <MenuSeparator />
            <MenuItem className={menuItem} onClick={() => setModel(true)}>
              <Cpu size={16} strokeWidth={1.75} aria-hidden /> Default model
            </MenuItem>
            {!p.isHome && (
              <>
                <MenuSeparator />
                <MenuItem className={menuItem} onClick={() => setRenaming(true)}>
                  <Pencil size={16} strokeWidth={1.75} aria-hidden /> Rename
                </MenuItem>
                <MenuSeparator />
                <MenuItem className={menuDanger} onClick={() => setDeleting(true)}>
                  <Trash2 size={16} strokeWidth={1.75} aria-hidden /> Delete
                </MenuItem>
              </>
            )}
          </MenuButton>
        </div>
      )}
      {open && top.length === 0 && <p className="px-3 pb-1 text-2 text-ink-3">No tasks.</p>}
      {open &&
        top.map((t) => (
          <div key={t.id}>
            <TaskRow task={t} />
            {mine
              .filter((c) => c.parentId === t.id && shown(c))
              .map((c) => (
                <TaskRow key={c.id} task={c} child />
              ))}
          </div>
        ))}
      <ProjectModel project={p} open={model} onOpenChange={setModel} />
      {!p.isHome && (
        <DeleteConfirm
          kind="project"
          id={p.id}
          path={ownershipPath(projects, tasks, { projectId: p.id })}
          open={deleting}
          onOpenChange={setDeleting}
          onConfirm={async () => {
            await api.deleteProject(p.id);
            await qc.invalidateQueries({ queryKey: ["projects"] });
            await qc.invalidateQueries({ queryKey: ["tasks"] });
          }}
        />
      )}
    </section>
  );
}

/** `focus`: a project to unfold and scroll to. */
export function ProjectTree({ className, focus }: { className?: string; focus?: string | null }) {
  const qc = useQueryClient();
  const projects = useProjects();
  const tasks = useTasks();
  const [creating, setCreating] = useState(false);
  const error = projects.error ?? tasks.error;
  return (
    <nav aria-label="Projects and tasks" className={cn("flex flex-col", className)}>
      <div className="flex h-8 items-center pr-1 pl-3">
        <span className="flex-1 text-2 font-medium text-ink-3">Projects</span>
        <button type="button" aria-label="New project" onClick={() => setCreating(true)} className={cn(iconClass("sm"), "text-ink-2")}>
          <FolderPlus size={16} strokeWidth={1.75} aria-hidden />
        </button>
      </div>
      {creating && (
        <InlineName
          label="New project name"
          placeholder="Project name"
          onSave={async (name) => {
            await api.createProject(name);
            await qc.invalidateQueries({ queryKey: ["projects"] });
          }}
          onDone={() => setCreating(false)}
        />
      )}
      <FormError error={error} className="px-3 py-2" />
      {projects.data?.map((p) => (
        <ProjectSection key={p.id} project={p} tasks={tasks.data ?? []} projects={projects.data ?? []} focused={p.id === focus} />
      ))}
    </nav>
  );
}
