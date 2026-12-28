// "Needs you": each task with calls waiting for a decision, what tasks suggested, runs and schedules that failed, and providers that cannot be reached.
import type { ComponentProps } from "react";
import type { NeedsYou as Needs } from "@cortex/shared";
import { count } from "../lib/format.ts";
import { needsCount, projectNameOf, taskTitle, useNeeds, useProjects, useTasks } from "../lib/ownership.ts";
import { Clamp } from "./Clamp.tsx";
import { Entry } from "./Entry.tsx";
import { FormError } from "./Form.tsx";
import { useModelLists } from "./ModelPicker.tsx";
import { SectionTitle } from "./Page.tsx";
import { loadError } from "../lib/api.ts";
import { RowLink } from "./RowLink.tsx";

/** The project a task is in, by its shown name; null without one and while the lists load. */
type ProjectOf = (taskId: string) => string | null;

function Row({ error, ...row }: ComponentProps<typeof RowLink> & { error?: string }) {
  return (
    <Entry state={row.state} gap="sm">
      <RowLink {...row} />
      {error && (
        <div className="pl-6">
          <Clamp lines={2} className="text-2 wrap-anywhere text-ink-3">
            {error}
          </Clamp>
        </div>
      )}
    </Entry>
  );
}

export function NeedsYouList({ data, projectOf = () => null, providers = [] }: { data: Needs; projectOf?: ProjectOf; providers?: { id: string; name: string; error: string }[] }) {
  const { memories, skills, schedules } = data.suggested;
  const saved = [memories && count(memories, "memory"), skills && count(skills, "skill")].filter(Boolean).join(" and ");
  const n = needsCount(data, providers.length);
  if (!n) return null;
  return (
    <section aria-label="Needs you, across all tasks" className="mb-6">
      <SectionTitle>Needs you · {n}</SectionTitle>
      {providers.map((p) => (
        <Row key={p.id} state="failed" to="/settings/models" title={`${p.name} cannot be reached`} detail="Models" error={p.error} />
      ))}
      {data.tasks.map((t) => {
        const detail = [t.count > 1 && `${t.count} waiting`, projectOf(t.taskId)].filter(Boolean).join(" · ");
        return <Row key={t.taskId} state="waiting" to={`/t/${t.taskId}`} title={taskTitle(t)} detail={detail} at={t.since} />;
      })}
      {saved && <Row state="waiting" to="/settings/memories" title={`${saved} suggested`} detail="Memories & skills" />}
      {schedules > 0 && <Row state="waiting" to="/scheduled" title={`${count(schedules, "schedule")} suggested`} detail="Scheduled" />}
      {data.failed.map((f) => (
        <Row
          key={f.runId}
          state="failed"
          to={`/t/${f.taskId}`}
          title={taskTitle({ title: f.taskTitle })}
          detail={["Run failed", projectOf(f.taskId)].filter(Boolean).join(" · ")}
          at={f.at}
          error={f.error}
        />
      ))}
      {data.schedules.map((w) => (
        <Row key={w.id} state="failed" to={`/scheduled#${w.id}`} title={w.title} detail="Schedule failed" at={w.at} error={w.error} />
      ))}
    </section>
  );
}

export function NeedsYou() {
  const needs = useNeeds();
  const tasks = useTasks();
  const projects = useProjects();
  const projectOf: ProjectOf = (taskId) => projectNameOf(projects.data, tasks.data?.find((t) => t.id === taskId)?.projectId);
  const lists = useModelLists();
  const providers = (lists.data ?? []).flatMap((p) => (p.error ? [{ id: p.providerId, name: p.providerName, error: p.error }] : []));
  const error = loadError(needs);
  if (error) return <FormError error={error} className="mb-6" />;
  return needs.data ? <NeedsYouList data={needs.data} projectOf={projectOf} providers={providers} /> : null;
}
