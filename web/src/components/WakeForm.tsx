// The form for a scheduled run: run a prompt or watch a source, when, and where results go.
import { useEffect, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import type { WakeInput, WakeSchedule, WakeSummary, WakeTarget } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { clock } from "../lib/time.ts";
import { projectLabel, useProjects } from "../lib/ownership.ts";
import { WEEKDAYS, WHEN_OPTIONS, initialWhen, toSchedule, type When } from "../lib/schedule.ts";
import { Tabs } from "./Page.tsx";
import { Button, Field, Select, Switch, TextInput, errorText } from "./Form.tsx";

const area = "min-h-20 w-full min-w-0 rounded-1 border border-rule-strong bg-raised px-2.5 py-2 text-3 text-ink outline-none placeholder:text-ink-3 focus:border-ink";
const WEB = "web_fetch";

type Does = "prompt" | "watch";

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

/** `taskId`: a follow-up started from that task, which gets the result. */
export function WakeForm({ wake, onDone, taskId }: { wake?: WakeSummary; onDone: () => void; taskId?: string }) {
  const projects = useProjects();
  const connections = useQuery({ queryKey: ["connections"], queryFn: api.connections });
  const tasks = useQuery({ queryKey: ["tasks"], queryFn: api.tasks });
  const [does, setDoes] = useState<Does>(wake?.source ? "watch" : "prompt");
  const watch = does === "watch";
  const [title, setTitle] = useState(wake?.title ?? "");
  const [instruction, setInstruction] = useState(wake?.instruction ?? "");
  const [filter, setFilter] = useState(wake?.filter ?? "");
  const [projectId, setProjectId] = useState(wake?.projectId ?? "p_home");
  const [tool, setTool] = useState(wake?.source?.tool ?? WEB);
  const [url, setUrl] = useState(String(wake?.source?.tool === WEB ? (wake.source.args.url ?? "") : ""));
  const [args, setArgs] = useState(wake?.source && wake.source.tool !== WEB ? JSON.stringify(wake.source.args) : "{}");
  const [w, setW] = useState(() => initialWhen(wake?.schedule, taskId ? "once" : "daily"));
  const [target, setTarget] = useState<WakeTarget>(wake?.target ?? (taskId ? "task" : "updates"));
  const [targetTaskId, setTargetTaskId] = useState(wake?.targetTaskId ?? taskId ?? "");
  const [notify, setNotify] = useState(wake?.notify ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const once = w.when === "once";
  const schedule = toSchedule(w);
  // A watch repeats; a one-time run can answer in a task, a repeating one can start a task each time.
  const whenOptions = WHEN_OPTIONS.filter((o) => !watch || o.value !== "once");
  const targets: { value: WakeTarget; label: string }[] = [{ value: "updates", label: "Home" }, once ? { value: "task", label: "A task" } : { value: "new_task", label: "A new task each time" }];
  const shownTarget = watch ? "updates" : targets.some((t) => t.value === target) ? target : "updates";

  function chooseDoes(d: Does) {
    setDoes(d);
    if (d === "watch" && w.when === "once") setW({ ...w, when: "30" });
  }

  const sourceTools = (connections.data ?? [])
    .filter((c) => c.status === "ready" && c.projectIds.includes(projectId))
    .flatMap((c) =>
      c.tools
        .filter((t) => t.readOnly && t.gate === "run")
        // A mail search is offered as a watch on unread mail, with its arguments filled in.
        .map((t) =>
          c.kind === "mail" && t.name === "search" ? { value: t.toolName, label: `Mail: unread in ${c.name}`, args: '{"unread": true}' } : { value: t.toolName, label: t.toolName, args: "{}" },
        ),
    );
  const chooseTool = (next: string) => {
    setTool(next);
    setArgs(sourceTools.find((t) => t.value === next)?.args ?? "{}");
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!schedule) return setError("Choose when it runs.");
    let source: WakeInput["source"] = null;
    if (watch) {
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
      filter: watch ? filter.trim() : "",
      schedule,
      source,
      target: shownTarget,
      targetTaskId: shownTarget === "task" ? targetTaskId || null : null,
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

  const projectOptions = [{ label: "", options: (projects.data ?? []).map((p) => ({ value: p.id, label: projectLabel(p) })) }];
  return (
    <form onSubmit={submit} className="grid gap-4">
      {!wake && (
        <Tabs
          value={does}
          onChange={chooseDoes}
          options={[
            { value: "prompt", label: "Run a prompt" },
            { value: "watch", label: "Watch a source" },
          ]}
        />
      )}
      <Field label="Title">
        {(id, d) => <TextInput id={id} aria-describedby={d} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={watch ? "Status page" : "Morning brief"} required maxLength={200} />}
      </Field>
      {(projects.data?.length ?? 0) > 1 && <Field label="Project">{(id) => <Select id={id} value={projectId} onChange={setProjectId} groups={projectOptions} />}</Field>}
      {watch && (
        <>
          <Field label="Source" hint={tool === WEB ? "Each change to the page counts as new." : "Each new item in the result counts as new."}>
            {(id) => <Select id={id} mono value={tool} onChange={chooseTool} groups={[{ label: "", options: [{ value: WEB, label: "Web page" }, ...sourceTools] }]} />}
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
          <Field label="Post only when" hint="Optional. Empty: every change is posted.">
            {(id, d) => (
              <textarea id={id} aria-describedby={d} value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="The status is no longer operational" className={area} maxLength={2000} />
            )}
          </Field>
        </>
      )}
      <Field label={watch ? "Then do" : "What to do"} hint={watch ? "Optional. Empty: matches are posted to Home." : undefined}>
        {(id, d) => (
          <textarea
            id={id}
            aria-describedby={d}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder={watch ? "Say what changed in one line" : "Summarize my calendar and anything due today"}
            required={!watch}
            className={area}
            maxLength={8000}
          />
        )}
      </Field>
      <div className="grid gap-2">
        <Field label="When">{(id) => <Select id={id} value={w.when} onChange={(v) => setW({ ...w, when: v as When })} groups={[{ label: "", options: whenOptions }]} />}</Field>
        {once && <Field label="At">{(id) => <TextInput id={id} type="datetime-local" value={w.at} onChange={(e) => setW({ ...w, at: e.target.value })} required />}</Field>}
        {w.when === "weekly" && (
          <Field label="On">
            {(id) => <Select id={id} value={w.weekday} onChange={(v) => setW({ ...w, weekday: v })} groups={[{ label: "", options: WEEKDAYS.map((d, i) => ({ value: String(i), label: d })) }]} />}
          </Field>
        )}
        {(w.when === "daily" || w.when === "weekdays" || w.when === "weekly") && (
          <Field label="At">{(id) => <TextInput id={id} type="time" value={w.time} onChange={(e) => setW({ ...w, time: e.target.value })} required />}</Field>
        )}
        {w.when === "minutes" && (
          <Field label="Minutes" hint="5 or more.">
            {(id, d) => (
              <TextInput id={id} aria-describedby={d} type="number" min={5} step={5} inputMode="numeric" value={w.minutes} onChange={(e) => setW({ ...w, minutes: e.target.value })} required />
            )}
          </Field>
        )}
        {w.when === "cron" && (
          <Field label="Cron" hint="minute hour day month weekday">
            {(id, d) => (
              <TextInput
                id={id}
                aria-describedby={d}
                value={w.cron}
                onChange={(e) => setW({ ...w, cron: e.target.value })}
                className="font-mono text-2"
                spellCheck={false}
                autoCapitalize="off"
                required
              />
            )}
          </Field>
        )}
      </div>
      <Preview schedule={schedule} />
      {!watch && <Field label="Post results to">{(id) => <Select id={id} value={shownTarget} onChange={(v) => setTarget(v as WakeTarget)} groups={[{ label: "", options: targets }]} />}</Field>}
      {shownTarget === "task" && (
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
          {busy ? "Saving" : wake ? "Save" : "Schedule"}
        </Button>
      </div>
    </form>
  );
}
