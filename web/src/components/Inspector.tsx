// What the task's prefix loaded: the notes, in the order the model sees them, and the skills it lists.
import { Link } from "react-router";
import type { TaskView } from "@cortex/shared";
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
          {context.more} more {context.more === 1 ? "note was" : "notes were"} left out to fit; the task finds them with memory_search.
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
      <p className="text-2 text-ink-3">
        Notes and skills were fixed when the task started.{" "}
        <Link to="/settings/memory" className="underline underline-offset-2">
          Memory settings
        </Link>
      </p>
    </div>
  );
}

/** The notes and skills loaded into a task, opened from its menu. */
export function Inspector({ context, open, onOpenChange }: { context: TaskView["context"]; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Loaded into this task">
      <InspectorBody context={context} />
    </Dialog>
  );
}
