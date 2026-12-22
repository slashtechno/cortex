// What a task has: the notes its prefix loaded, in the order the model sees them, the skills it lists, and the sites it alone may use in the user's browser.
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import type { TaskView } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { SiteList } from "./connections/Sites.tsx";
import { Dialog } from "./Form.tsx";

function InspectorBody({ context }: { context: TaskView["context"] }) {
  const notes = context?.notes ?? [];
  const skills = context?.skills ?? [];
  if (!notes.length && !skills.length && !context?.more) return <p className="text-3 text-ink-2">This task loaded no notes and no skills.</p>;
  const group = (kind: "instruction" | "fact", title: string) => {
    const xs = notes.filter((n) => n.kind === kind);
    return xs.length ? (
      <section>
        <h3 className="mb-1 text-2 font-medium text-ink-2">{title}</h3>
        <ul className="grid gap-1 text-3 text-ink">
          {xs.map((n) => (
            <li key={n.id} className="break-words">
              {n.text}
            </li>
          ))}
        </ul>
      </section>
    ) : null;
  };
  return (
    <div className="grid gap-4">
      {group("instruction", "Instructions")}
      {group("fact", "Facts")}
      {!!context?.more && (
        <p className="text-2 text-ink-3">
          {context.more} more {context.more === 1 ? "note was" : "notes were"} left out to fit. The task can still search for them.
        </p>
      )}
      {!!skills.length && (
        <section>
          <h3 className="mb-1 text-2 font-medium text-ink-2">Skills</h3>
          <ul className="grid gap-1 text-3">
            {skills.map((s) => (
              <li key={s.name}>
                <span className="font-mono text-2 text-ink">{s.name}</span> <span className="text-ink-2">{s.description}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Link to="/settings/memory" className="justify-self-start text-2 text-ink-3 underline underline-offset-2">
        Memory settings
      </Link>
    </div>
  );
}

/** The sites the user allowed this task in their browser; nothing when there are none. */
function TaskSites({ taskId }: { taskId: string }) {
  const connections = useQuery({ queryKey: ["connections"], queryFn: api.connections });
  return connections.data?.map((c) => {
    const grants = c.grants.filter((g) => g.task?.id === taskId);
    return grants.length ? (
      <section key={c.id} className="mt-4">
        <h3 className="text-2 font-medium text-ink-2">Sites allowed in {c.name}</h3>
        <SiteList connectionId={c.id} grants={grants} />
      </section>
    ) : null;
  });
}

/** The notes and skills loaded into a task and the sites it was allowed, opened from its menu. */
export function Inspector({ taskId, context, open, onOpenChange }: { taskId: string; context: TaskView["context"]; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Loaded into this task">
      <InspectorBody context={context} />
      {open && <TaskSites taskId={taskId} />}
    </Dialog>
  );
}
