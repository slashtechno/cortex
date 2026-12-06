// The form for a watch, a routine or a follow-up: what to do, when, from which source, and where results go.
import { useEffect, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import type { WakeInput, WakeKind, WakeSchedule, WakeSummary, WakeTarget } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { clock } from "../lib/time.ts";
import { useProjects } from "../lib/ownership.ts";
import { Button, Field, Select, Switch, TextInput, errorText } from "./Form.tsx";

const area = "min-h-20 w-full min-w-0 rounded-1 border border-rule-strong bg-raised px-2.5 py-2 text-3 text-ink outline-none placeholder:text-ink-3 focus:border-ink";
const WEB = "web_fetch";

type Repeat = "every" | "cron";

/** A local datetime-local value, an hour from now, rounded to the minute. */
const inAnHour = () => {
  const d = new Date(Date.now() + 3_600_000);
  d.setSeconds(0, 0);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const localValue = (at: number) => new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

/** The next three runs of a schedule, from the server, which knows the saved time zone. */
function Preview({ schedule }: { schedule: WakeSchedule | null }) {
  const [shown, setShown] = useState(schedule);
  useEffect(() => {
    const t = setTimeout(() => setShown(schedule), 300);
    return () => clearTimeout(t);
  }, [JSON.stringify(schedule)]);
  const q = useQuery({ queryKey: ["schedule", shown], queryFn: () => api.previewSchedule(shown!), enabled: !!shown, staleTime: 30_000 });
  if (!shown || !q.data) return null;
  if ("error" in q.data)
    return (
      <p role="alert" className="text-2 text-fail">
        {q.data.error}
      </p>
    );
  return (
    <div className="text-2 text-ink-2">
      <p>{q.data.text}</p>
      <ul aria-label="Next runs" className="mt-1 grid gap-0.5 font-mono text-1 text-ink-3 tabular-nums">
        {q.data.next.map((at) => (
          <li key={at}>{clock(at)}</li>
        ))}
      </ul>
    </div>
  );
}

export function WakeForm({ kind, wake, onDone, taskId }: { kind: WakeKind; wake?: WakeSummary; onDone: () => void; taskId?: string }) {
  const projects = useProjects();
  const connections = useQuery({ queryKey: ["connections"], queryFn: api.connections, enabled: kind === "watch" });
  const tasks = useQuery({ queryKey: ["tasks"], queryFn: api.tasks, enabled: kind === "follow-up" });
  const s = wake?.schedule;
  const [title, setTitle] = useState(wake?.title ?? "");
  const [instruction, setInstruction] = useState(wake?.instruction ?? "");
  const [filter, setFilter] = useState(wake?.filter ?? "");
  const [projectId, setProjectId] = useState(wake?.projectId ?? "p_home");
  const [tool, setTool] = useState(wake?.source?.tool ?? WEB);
  const [url, setUrl] = useState(String(wake?.source?.tool === WEB ? (wake.source.args.url ?? "") : ""));
  const [args, setArgs] = useState(wake?.source && wake.source.tool !== WEB ? JSON.stringify(wake.source.args) : "{}");
  const [repeat, setRepeat] = useState<Repeat>(s?.kind === "cron" ? "cron" : "every");
  const [minutes, setMinutes] = useState(String(s?.kind === "every" ? s.minutes : kind === "watch" ? 30 : 1440));
  const [cron, setCron] = useState(s?.kind === "cron" ? s.expr : "0 8 * * *");
  const [at, setAt] = useState(s?.kind === "once" ? localValue(s.at) : inAnHour());
  const [target, setTarget] = useState<WakeTarget>(wake?.target ?? (kind === "follow-up" && taskId ? "task" : "updates"));
  const [targetTaskId, setTargetTaskId] = useState(wake?.targetTaskId ?? taskId ?? "");
  const [notify, setNotify] = useState(wake?.notify ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const schedule: WakeSchedule | null =
    kind === "follow-up"
      ? at
        ? { kind: "once", at: new Date(at).getTime() }
        : null
      : repeat === "cron"
        ? cron.trim()
          ? { kind: "cron", expr: cron.trim() }
          : null
        : Number(minutes) > 0
          ? { kind: "every", minutes: Math.round(Number(minutes)) }
          : null;
  const sourceTools = (connections.data ?? [])
    .filter((c) => c.status === "ready" && c.projectIds.includes(projectId))
    .flatMap((c) => c.tools.filter((t) => t.readOnly && t.gate === "run").map((t) => ({ value: t.toolName, label: t.toolName })));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!schedule) return setError("Choose when it runs.");
    let source: WakeInput["source"] = null;
    if (kind === "watch") {
      if (tool === WEB) source = { tool: WEB, args: { url: url.trim() } };
      else {
        try {
          source = { tool, args: JSON.parse(args || "{}") as Record<string, unknown> };
        } catch {
          return setError("The arguments must be JSON, such as {}.");
        }
      }
    }
    const input: WakeInput = {
      title: title.trim(),
      instruction: instruction.trim(),
      filter: filter.trim(),
      schedule,
      source,
      target,
      targetTaskId: target === "task" ? targetTaskId || null : null,
      projectId,
      notify,
    };
    setBusy(true);
    try {
      if (wake) await api.updateWake(wake.id, input);
      else await api.createWake(input);
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const projectOptions = [{ label: "", options: (projects.data ?? []).map((p) => ({ value: p.id, label: p.isHome ? "Home" : p.name })) }];
  return (
    <form onSubmit={submit} className="grid gap-4">
      <Field label="Title">
        {(id, d) => (
          <TextInput
            id={id}
            aria-describedby={d}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={kind === "watch" ? "Inbox" : kind === "routine" ? "Morning brief" : "Check the deploy"}
            required
            maxLength={200}
          />
        )}
      </Field>
      {kind === "watch" && (
        <>
          {(projects.data?.length ?? 0) > 1 && <Field label="Project">{(id) => <Select id={id} value={projectId} onChange={setProjectId} groups={projectOptions} />}</Field>}
          <Field label="Source" hint={tool === WEB ? "Each change to the page counts as new." : "Each new item in the result counts as new."}>
            {(id) => <Select id={id} mono value={tool} onChange={setTool} groups={[{ label: "", options: [{ value: WEB, label: "Web page" }, ...sourceTools] }]} />}
          </Field>
          {tool === WEB ? (
            <Field label="Address">
              {(id) => (
                <TextInput id={id} type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/status" required className="font-mono text-2" />
              )}
            </Field>
          ) : (
            <Field label="Arguments" hint="JSON passed to the tool on every check.">
              {(id, d) => <textarea id={id} aria-describedby={d} value={args} onChange={(e) => setArgs(e.target.value)} className={`${area} font-mono text-2`} />}
            </Field>
          )}
          <Field label="Surface only" hint="Anything else is skipped without a run.">
            {(id, d) => (
              <textarea
                id={id}
                aria-describedby={d}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Mail from a person that asks me for something"
                className={area}
                maxLength={2000}
              />
            )}
          </Field>
        </>
      )}
      <Field label={kind === "watch" ? "Then" : "What to do"} hint={kind === "watch" ? "Optional. With nothing here, matching items are posted to Updates." : undefined}>
        {(id, d) => (
          <textarea
            id={id}
            aria-describedby={d}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder={kind === "watch" ? "Draft a reply to each one" : "Summarize my calendar and anything due today"}
            required={kind !== "watch"}
            className={area}
            maxLength={8000}
          />
        )}
      </Field>
      {kind === "follow-up" ? (
        <Field label="When">{(id) => <TextInput id={id} type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} required />}</Field>
      ) : (
        <div className="grid gap-2">
          <Field label="Repeat">
            {(id) => (
              <Select
                id={id}
                value={repeat}
                onChange={(v) => setRepeat(v as Repeat)}
                groups={[
                  {
                    label: "",
                    options: [
                      { value: "every", label: "Every few minutes or hours" },
                      { value: "cron", label: "On a cron schedule" },
                    ],
                  },
                ]}
              />
            )}
          </Field>
          {repeat === "every" ? (
            <Field label="Every (minutes)" hint="5 or more.">
              {(id, d) => <TextInput id={id} aria-describedby={d} type="number" min={5} step={5} inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} required />}
            </Field>
          ) : (
            <Field label="Cron" hint="minute hour day month weekday">
              {(id, d) => (
                <TextInput id={id} aria-describedby={d} value={cron} onChange={(e) => setCron(e.target.value)} className="font-mono text-2" spellCheck={false} autoCapitalize="off" required />
              )}
            </Field>
          )}
        </div>
      )}
      <Preview schedule={schedule} />
      {kind !== "watch" && (
        <Field label="Results go to">
          {(id) => (
            <Select
              id={id}
              value={target}
              onChange={(v) => setTarget(v as WakeTarget)}
              groups={[
                {
                  label: "",
                  options: [{ value: "updates", label: "Updates" }, ...(kind === "routine" ? [{ value: "new_task", label: "A new task each time" }] : [{ value: "task", label: "A task" }])],
                },
              ]}
            />
          )}
        </Field>
      )}
      {target === "task" && (
        <Field label="Task">
          {(id) => (
            <Select
              id={id}
              value={targetTaskId}
              onChange={setTargetTaskId}
              placeholder="Choose a task"
              groups={[{ label: "", options: (tasks.data ?? []).filter((t) => t.kind === "chat").map((t) => ({ value: t.id, label: t.title || "Untitled" })) }]}
            />
          )}
        </Field>
      )}
      {/* biome-ignore lint/a11y/noLabelWithoutControl: Switch renders its control inside the label */}
      <label className="flex items-center justify-between gap-3 text-3">
        Send a notification for each post
        <Switch checked={notify} onChange={setNotify} label="Send a notification for each post" />
      </label>
      {error && (
        <p role="alert" className="text-2 text-fail">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="quiet" onClick={onDone}>
          Cancel
        </Button>
        <Button variant="primary" type="submit" disabled={busy}>
          {busy ? "Saving" : wake ? "Save" : kind === "watch" ? "Start watching" : kind === "routine" ? "Add routine" : "Add follow-up"}
        </Button>
      </div>
    </form>
  );
}
