// The form for a schedule: what to do, when, where it runs, and optionally a source that runs it only when it has something new.
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { UNCATEGORIZED, MAX_FILTER, MAX_INSTRUCTION, MAX_TITLE, type Mode, type ScheduleInput, type ScheduleSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { taskTitle, useConnections, useProjects, useTasks } from "../lib/ownership.ts";
import { BrowserPicker, useBrowsers } from "./BrowserPicker.tsx";
import { ProjectPicker } from "./ProjectPicker.tsx";
import { initialWhen, toTiming } from "../lib/timing.ts";
import { useZone } from "../lib/time.ts";
import { WhenFields } from "./WhenFields.tsx";
import { MODES } from "./ModeSwitch.tsx";
import { Segmented } from "./Segmented.tsx";
import { Field, FormActions, FormError, Select, Switch, TextArea, TextInput } from "./Form.tsx";

const WEB = "web_fetch";
// The source choice for a schedule that runs every time it is due.
const NONE = "none";

/** `taskId`: the task a new one is set in. */
export function ScheduleForm({ schedule, taskId, onDone }: { schedule?: ScheduleSummary; taskId?: string; onDone: () => void }) {
  const projects = useProjects();
  const connections = useConnections();
  const [title, setTitle] = useState(schedule?.title ?? "");
  const [instruction, setInstruction] = useState(schedule?.instruction ?? "");
  const [filter, setFilter] = useState(schedule?.filter ?? "");
  const [chosen, setProjectId] = useState(schedule?.projectId);
  // The task it can continue; one set on the Scheduled page has none.
  const ownTask = schedule?.targetTaskId ?? schedule?.originTaskId ?? taskId;
  const task = useTasks().data?.find((t) => t.id === ownTask);
  const [here, setHere] = useState(schedule ? !!schedule.targetTaskId : !!taskId);
  // Unchosen means Uncategorized, which the server also assumes.
  const project = projects.data?.find((p) => p.id === (chosen ?? UNCATEGORIZED));
  const projectId = here && task ? task.projectId : (chosen ?? task?.projectId ?? project?.id);
  const [tool, setTool] = useState(schedule?.source?.tool ?? NONE);
  const sourced = tool !== NONE;
  const [url, setUrl] = useState(String(schedule?.source?.tool === WEB ? (schedule.source.args.url ?? "") : ""));
  // A connection source keeps the arguments it was set with, or its preset.
  const zone = useZone();
  const [first] = useState(() => initialWhen(schedule?.timing, "daily", zone));
  const [w, setW] = useState(first);
  const [notify, setNotify] = useState(schedule?.notify ?? true);
  // Unchosen, a new schedule's runs take its project's mode.
  const [chosenMode, setMode] = useState<Mode | null>(schedule?.mode ?? null);
  const mode = chosenMode ?? project?.mode ?? "strict";

  const [browser, setBrowser] = useState<string | null>(schedule?.browser ?? null);
  const browsers = useBrowsers(projectId);

  // Left alone, the time keeps the seconds the form does not show, so saving is no change of time.
  const timing = schedule && w === first ? schedule.timing : toTiming(w, zone);

  // One group per connection, so a long list is searched by connection name too.
  const sources = (connections.data ?? [])
    .filter((c) => !!projectId && c.projectIds.includes(projectId))
    .map((c) => ({
      label: c.name,
      options: c.tools
        .filter((t) => t.readOnly)
        // A mail search is offered as a source of unread mail, with its arguments filled in.
        .map((t) => (c.kind === "mail" && t.name === "search" ? { value: t.toolName, label: "Unread mail", args: { unread: true } } : { value: t.toolName, label: t.name, args: {} })),
    }))
    .filter((g) => g.options.length);
  // The source it was saved with keeps its arguments, which this form does not show.
  const args = tool === schedule?.source?.tool ? schedule.source.args : (sources.flatMap((g) => g.options).find((t) => t.value === tool)?.args ?? {});
  // A source is re-read on a repeat, so choosing one turns a one-off into a repeat.
  const chooseTool = (next: string) => {
    setTool(next);
    if (next !== NONE && w.when === "once") setW({ ...w, when: "15" });
  };

  const save = useMutation({
    mutationFn: async () => {
      if (!timing) throw new Error("Choose when it runs.");
      const input: ScheduleInput = {
        title: title.trim(),
        instruction: instruction.trim(),
        filter: sourced ? filter.trim() : "",
        timing,
        source: sourced ? { tool, args: tool === WEB ? { url: url.trim() } : args } : null,
        targetTaskId: here && ownTask ? ownTask : null,
        ...(projectId ? { projectId } : {}),
        notify,
        mode,
        browser,
      };
      if (schedule) await api.updateSchedule(schedule.id, input);
      else await api.createSchedule({ ...input, ...(taskId ? { originTaskId: taskId } : {}) });
      onDone();
    },
  });

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <Field label="Title">
        {(id, d) => <TextInput id={id} aria-describedby={d} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Morning brief" required maxLength={MAX_TITLE} />}
      </Field>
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
      {ownTask ? (
        <Field label="Runs in" hint={here ? "Each run goes on from the conversation." : "Runs do not see earlier ones."}>
          {(id, d) => (
            <Select
              id={id}
              aria-describedby={d}
              value={here ? "here" : "new"}
              onChange={(v) => setHere(v === "here")}
              options={[
                { value: "here", label: taskId ? "This task" : task ? taskTitle(task) : "Its task" },
                { value: "new", label: "A new task each time" },
              ]}
            />
          )}
        </Field>
      ) : (
        <p className="text-3 text-ink-2">Each run starts a new task.</p>
      )}
      {!here && (projects.data?.length ?? 0) > 1 && <Field label="Project">{(id) => <ProjectPicker id={id} value={projectId ?? ""} onChange={setProjectId} projects={projects.data!} />}</Field>}
      {!here && (
        <div className="flex items-center justify-between gap-3 text-3">
          Approval mode for its runs
          <Segmented label="Approval mode for its runs" value={mode} options={MODES} onChange={setMode} />
        </div>
      )}
      {!here && browsers.length > 0 && (
        <Field label="Browser" hint="In your browser, runs use only sites you always allow there.">
          {(id) => <BrowserPicker id={id} projectId={projectId} value={browser} onChange={setBrowser} />}
        </Field>
      )}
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
      <WhenFields value={w} onChange={setW} repeats={sourced} />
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
