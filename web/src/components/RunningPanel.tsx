// The side panel's list of what a task keeps running: its apps, then the commands the agent checks on.
import { useLocation } from "react-router";
import { useOwnership } from "../lib/ownership.ts";
import { useRunning } from "../lib/running.ts";
import { callLink } from "../lib/threadScroll.ts";
import { AppRow } from "./AppRow.tsx";
import { CommandRow } from "./CommandRow.tsx";
import { FormError } from "./Form.tsx";
import { Empty, SectionTitle } from "./Page.tsx";

/** `covering`: the panel lies over the conversation, so a link into it closes the panel. */
export function RunningPanel({ taskId, covering }: { taskId: string; covering: boolean }) {
  const { apps, commands, error } = useRunning(taskId);
  const pathOf = useOwnership();
  const { search } = useLocation();
  const from = (j: { id: string; taskId: string | null }) => callLink(j.taskId, j.id, covering || j.taskId !== taskId ? "" : search);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-[var(--gutter)] py-4">
      <FormError error={error} />
      {!error && !apps.length && !commands.length && <Empty title="Nothing is running" detail="Apps and background commands show here." />}
      {apps.length > 0 && (
        <section aria-label="Apps">
          <SectionTitle>Apps</SectionTitle>
          <ul>
            {apps.map((a) => (
              <AppRow key={a.id} app={a} path={pathOf(a)} from={from(a)} />
            ))}
          </ul>
        </section>
      )}
      {commands.length > 0 && (
        <section aria-label="Background commands">
          <SectionTitle>Background commands</SectionTitle>
          <ul>
            {commands.map((j) => (
              <CommandRow key={j.id} job={j} from={from(j)} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
