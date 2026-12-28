// Search across tasks and jump to a project: a field and its hits in a dialog near the top (a sheet under the top edge on phones), opened by Cmd/Ctrl+K or a Search button.
import { cn } from "../lib/cn.ts";
import { STORED, useStored } from "../lib/stored.ts";
import { useId, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { Search, X } from "lucide-react";
import { UNCATEGORIZED, type ProjectSummary, type TaskHit } from "@cortex/shared";
import { hitHref, useTaskSearch } from "../lib/search.ts";
import { useListNav } from "../lib/listNav.ts";
import { TaskHits, hitId } from "./TaskHits.tsx";
import { backdrop, floatClass } from "../lib/control.ts";
import { FormError, iconClass } from "./Form.tsx";
import { Empty } from "./Page.tsx";
import { Segmented } from "./Segmented.tsx";
import { byActivity, useProjects, useTasks } from "../lib/ownership.ts";

/** `project`: the project the user is in, offered as a narrower scope. */
export function SearchPalette({ open, onOpenChange, project }: { open: boolean; onOpenChange: (o: boolean) => void; project: { id: string; name: string } | null }) {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useStored(STORED.searchScope);
  const here = scope === "project" && project ? project.id : null;
  const search = useTaskSearch(query, here);
  const hits = search.q && search.data ? search.data.hits : [];
  // Projects whose name holds the query, most recent first; all of them before anything is typed.
  const words = query.trim().toLowerCase();
  const projects = byActivity(useProjects().data ?? [], useTasks().data ?? []).filter((p) => p.id !== UNCATEGORIZED && p.name.toLowerCase().includes(words));
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const pick = (h: TaskHit) => {
    onOpenChange(false);
    navigate(hitHref(h));
  };
  const jump = (p: ProjectSummary) => {
    onOpenChange(false);
    navigate(`/tasks?project=${p.id}`);
  };
  const nav = useListNav(
    projects.length + hits.length,
    (i) => (i < projects.length ? jump(projects[i]!) : !search.stale && pick(hits[i - projects.length]!)),
    `${words}|${search.q}|${here}|${search.dataUpdatedAt}`,
  );
  const rows = projects.length + hits.length;

  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange} onOpenChangeComplete={(o) => !o && setQuery("")}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className={backdrop} />
        <BaseDialog.Popup
          initialFocus={input}
          aria-label="Search"
          className={cn(
            floatClass,
            "fixed inset-x-2 top-[max(0.5rem,env(safe-area-inset-top))] z-50 flex max-h-[min(36rem,calc(var(--screen)-1rem))] flex-col overflow-hidden transition-[opacity,translate] duration-[var(--dur-base)] ease-[var(--ease-out)] data-[ending-style]:-translate-y-1 data-[ending-style]:opacity-0 data-[starting-style]:-translate-y-1 data-[starting-style]:opacity-0 sm:inset-x-auto sm:top-[12dvh] sm:left-1/2 sm:max-h-[70dvh] sm:w-[min(40rem,calc(100vw-2rem))] sm:-translate-x-1/2",
          )}
        >
          <div className="flex h-12 shrink-0 items-center gap-2.5 border-b border-rule px-3.5 text-ink-3">
            <Search size={16} strokeWidth={1.75} aria-hidden />
            <input
              ref={input}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => void nav.onKey(e)}
              role="combobox"
              aria-expanded={rows > 0}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={rows ? hitId(listId, nav.active) : undefined}
              aria-label="Search tasks and projects"
              placeholder="Search tasks and projects"
              autoComplete="off"
              spellCheck={false}
              className="h-full min-w-0 flex-1 bg-transparent text-4 text-ink outline-none placeholder:text-ink-3"
            />
            <BaseDialog.Close aria-label="Close" title="Close" className={cn(iconClass("md"), "-mr-1.5 text-ink-3")}>
              <X size={16} strokeWidth={1.75} aria-hidden />
            </BaseDialog.Close>
          </div>
          {project && (
            <div className="flex shrink-0 items-center gap-2 border-b border-rule px-3.5 py-2">
              <Segmented
                label="Where to search"
                value={scope}
                onChange={setScope}
                options={[
                  { value: "project", label: project.name },
                  { value: "all", label: "Everywhere" },
                ]}
                className="min-w-0"
              />
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
            {search.error ? (
              <FormError error={search.error} className="px-2.5 py-3" />
            ) : rows ? (
              <>
                <TaskHits id={listId} hits={hits} projects={projects} active={nav.active} onActive={nav.setActive} onPick={pick} onPickProject={jump} />
                {search.pending && !hits.length && <p className="px-2.5 py-3 text-2 text-ink-3">Searching</p>}
              </>
            ) : search.pending ? (
              <p className="px-2.5 py-3 text-2 text-ink-3">Searching</p>
            ) : (
              <Empty className="py-8" title="Nothing matches" />
            )}
          </div>
          {search.data?.semantic === "indexing" && <p className="shrink-0 border-t border-rule px-3.5 py-2 text-1 text-ink-3">Search by meaning covers part of the tasks while indexing.</p>}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}
