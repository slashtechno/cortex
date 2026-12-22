// The Scheduled page's form: what to do, when, and optionally a source that runs it only when it has something new.
import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { MAX_FILTER, MAX_INSTRUCTION, MAX_TITLE, RECOMMENDED_LIMITS, type Mode, type ScheduleInput, type ScheduleSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { useProjects, useSettings } from "../lib/ownership.ts";
import { BrowserPicker, useBrowsers } from "./BrowserPicker.tsx";
import { ProjectPicker } from "./ProjectPicker.tsx";
import { firstRepeat, initialWhen, toTiming } from "../lib/timing.ts";
import { useZone } from "../lib/time.ts";
import { WhenFields } from "./WhenFields.tsx";
import { MODES } from "./ModeSwitch.tsx";
import { Segmented } from "./Segmented.tsx";
import { Field, FormActions, FormError, Select, Switch, TextArea, TextInput } from "./Form.tsx";

const WEB = "web_fetch";
// The source choice for a schedule that runs every time it is due.
const NONE = "none";

export function ScheduleForm({ schedule, onDone }: { schedule?: ScheduleSummary; onDone: () => void }) {
  const projects = useProjects();
  const connections = useQuery({ queryKey: ["connections"], queryFn: api.connections });
  const [title, setTitle] = useState(schedule?.title ?? "");
  const [instruction, setInstruction] = useState(schedule?.instruction ?? "");
  const [filter, setFilter] = useState(schedule?.filter ?? "");
  const [chosen, setProjectId] = useState(schedule?.projectId ?? null);
  // Unchosen means Home, which the server also assumes.
  const projectId = chosen ?? projects.data?.find((p) => p.isHome)?.id ?? null;
  const [tool, setTool] = useState(schedule?.source?.tool ?? NONE);
  const sourced = tool !== NONE;
  const [url, setUrl] = useState(String(schedule?.source?.tool === WEB ? (schedule.source.args.url ?? "") : ""));
  // A connection source keeps the arguments it was set with, or its preset.
  const [args, setArgs] = useState<Record<string, unknown>>(schedule?.source && schedule.source.tool !== WEB ? schedule.source.args : {});
  const zone = useZone();
  const [w, setW] = useState(() => initialWhen(schedule?.timing, "daily", zone));
  const [notify, setNotify] = useState(schedule?.notify ?? true);
  // Unchosen, a new schedule's runs take its project's mode.
  const [chosenMode, setMode] = useState<Mode | null>(schedule?.mode ?? null);
  const mode = chosenMode ?? projects.data?.find((p) => p.id === projectId)?.mode ?? "strict";

  const [browser, setBrowser] = useState<string | null>(schedule?.browser ?? null);
  const browsers = useBrowsers(projectId ?? undefined);

  const timing = toTiming(w, zone);

  // One group per connection, so a long list is searched by connection name too.
  const sources = (connections.data ?? [])
    .filter((c) => c.status === "ready" && !!projectId && c.projectIds.includes(projectId))
    .map((c) => ({
      label: c.name,
      options: c.tools
        .filter((t) => t.readOnly && t.gate === "run")
        // A mail search is offered as a source of unread mail, with its arguments filled in.
        .map((t) => (c.kind === "mail" && t.name === "search" ? { value: t.toolName, label: "Unread mail", args: { unread: true } } : { value: t.toolName, label: t.name, args: {} })),
    }))
    .filter((g) => g.options.length);
  const every = useSettings().data?.values.everyMinutes ?? RECOMMENDED_LIMITS.everyMinutes;
  // A source is re-read on a repeat, so choosing one turns a one-off into the first repeat Limits allows.
  const chooseTool = (next: string) => {
    setTool(next);
    setArgs(sources.flatMap((g) => g.options).find((t) => t.value === next)?.args ?? {});
    if (next !== NONE && w.when === "once") setW({ ...w, when: firstRepeat(every) });
  };

  const save = useMutation({
    mutationFn: async () => {
      if (!timing) throw new Error("Choose when it runs.");
      let source: ScheduleInput["source"] = null;
      if (sourced) {
        source = tool === WEB ? { tool: WEB, args: { url: url.trim() } } : { tool, args };
      }
      const input: ScheduleInput = {
        title: title.trim(),
        instruction: instruction.trim(),
        filter: sourced ? filter.trim() : "",
        timing,
        source,
        ...(projectId ? { projectId } : {}),
        notify,
        mode,
        browser,
      };
      if (schedule) await api.updateSchedule(schedule.id, input);
      else await api.createSchedule(input);
      onDone();
    },
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate();
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <Field label="Title">
        {(id, d) => <TextInput id={id} aria-describedby={d} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Morning brief" required maxLength={MAX_TITLE} />}
      </Field>
      {(projects.data?.length ?? 0) > 1 && <Field label="Project">{(id) => <ProjectPicker id={id} value={projectId ?? ""} onChange={setProjectId} projects={projects.data!} />}</Field>}
      <Field label="What to do" hint={sourced ? "Optional. Empty: lists what is new." : undefined}>
        {(id, d) => (
          <TextArea
            id={id}
            aria-describedby={d}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder="Summarize my calendar and anything due today"
            required={!sourced}
            maxLength={MAX_INSTRUCTION}
          />
        )}
      </Field>
      {/* A one-off that continues a task reads no source. */}
      {!schedule?.targetTaskId && (
        <Field label="Source" hint={sourced ? (tool === WEB ? "Runs only when the page changes." : "Runs only when the result has a new item.") : "Optional. Runs only when it has something new."}>
          {(id, d) => (
            <Select
              id={id}
              aria-describedby={d}
              value={tool}
              onChange={chooseTool}
              groups={[{ label: "", options: [{ value: NONE, label: "None" }] }, { label: "Web", options: [{ value: WEB, label: "Web page" }] }, ...sources]}
            />
          )}
        </Field>
      )}
      {sourced && (
        <>
          {tool === WEB && (
            <Field label="Address">
              {(id) => <TextInput id={id} type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/status" required mono />}
            </Field>
          )}
          <Field label="Only when" hint="Optional. Empty: every change counts.">
            {(id, d) => <TextArea id={id} aria-describedby={d} value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="The status is no longer operational" maxLength={MAX_FILTER} />}
          </Field>
        </>
      )}
      <WhenFields value={w} onChange={setW} only={schedule?.targetTaskId ? "once" : sourced ? "repeat" : undefined} />
      {/* A follow-up runs in its task, in that task's mode. */}
      {!schedule?.targetTaskId && (
        <div className="flex items-center justify-between gap-3 text-3">
          Approval mode for its runs
          <Segmented label="Approval mode for its runs" value={mode} options={MODES} onChange={setMode} />
        </div>
      )}
      {!schedule?.targetTaskId && browsers.length > 0 && (
        <Field label="Browser" hint="In your browser, runs use only sites you already allow there.">
          {(id) => <BrowserPicker id={id} projectId={projectId ?? undefined} value={browser} onChange={setBrowser} />}
        </Field>
      )}
      {/* biome-ignore lint/a11y/noLabelWithoutControl: Switch renders its control inside the label */}
      <label className="flex items-center justify-between gap-3 text-3">
        Send a notification with each update
        <Switch checked={notify} onChange={setNotify} label="Send a notification with each update" />
      </label>
      <FormError error={save.error} />
      <FormActions submit={schedule ? "Save" : "Schedule"} busy="Saving" pending={save.isPending} onCancel={onDone} />
    </form>
  );
}
