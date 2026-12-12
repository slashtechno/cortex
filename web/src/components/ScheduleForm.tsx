// The Scheduled page's form: a routine (a prompt in a new task each time) or a watch (a source re-read for new items), and when.
import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { MAX_FILTER, MAX_INSTRUCTION, MAX_TITLE, type ScheduleInput, type ScheduleSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { area } from "../lib/control.ts";
import { useProjects } from "../lib/ownership.ts";
import { ProjectPicker } from "./ProjectPicker.tsx";
import { initialWhen, toTiming } from "../lib/timing.ts";
import { useZone } from "../lib/time.ts";
import { WhenFields } from "./WhenFields.tsx";
import { Tabs } from "./Page.tsx";
import { Button, Field, Select, Switch, TextInput, FormError } from "./Form.tsx";

const WEB = "web_fetch";

type Does = "routine" | "watch";

export function ScheduleForm({ schedule, onDone }: { schedule?: ScheduleSummary; onDone: () => void }) {
  const projects = useProjects();
  const connections = useQuery({ queryKey: ["connections"], queryFn: api.connections });
  const [does, setDoes] = useState<Does>(schedule?.source ? "watch" : "routine");
  const watch = does === "watch";
  const [title, setTitle] = useState(schedule?.title ?? "");
  const [instruction, setInstruction] = useState(schedule?.instruction ?? "");
  const [filter, setFilter] = useState(schedule?.filter ?? "");
  const [chosen, setProjectId] = useState(schedule?.projectId ?? null);
  // Unchosen means Home, which the server also assumes.
  const projectId = chosen ?? projects.data?.find((p) => p.isHome)?.id ?? null;
  const [tool, setTool] = useState(schedule?.source?.tool ?? WEB);
  const [url, setUrl] = useState(String(schedule?.source?.tool === WEB ? (schedule.source.args.url ?? "") : ""));
  // A connection watch keeps the arguments it was set with, or its preset.
  const [args, setArgs] = useState<Record<string, unknown>>(schedule?.source && schedule.source.tool !== WEB ? schedule.source.args : {});
  const zone = useZone();
  const [w, setW] = useState(() => initialWhen(schedule?.timing, "daily", zone));
  const [notify, setNotify] = useState(schedule?.notify ?? true);

  const timing = toTiming(w, zone);

  function chooseDoes(d: Does) {
    setDoes(d);
    if (d === "watch" && w.when === "once") setW({ ...w, when: "30" });
  }

  // One group per connection, so a long list is searched by connection name too.
  const sources = (connections.data ?? [])
    .filter((c) => c.status === "ready" && !!projectId && c.projectIds.includes(projectId))
    .map((c) => ({
      label: c.name,
      options: c.tools
        .filter((t) => t.readOnly && t.gate === "run")
        // A mail search is offered as a watch on unread mail, with its arguments filled in.
        .map((t) => (c.kind === "mail" && t.name === "search" ? { value: t.toolName, label: "Unread mail", args: { unread: true } } : { value: t.toolName, label: t.name, args: {} })),
    }))
    .filter((g) => g.options.length);
  const chooseTool = (next: string) => {
    setTool(next);
    setArgs(sources.flatMap((g) => g.options).find((t) => t.value === next)?.args ?? {});
  };

  const save = useMutation({
    mutationFn: async () => {
      if (!timing) throw new Error("Choose when it runs.");
      let source: ScheduleInput["source"] = null;
      if (watch) {
        source = tool === WEB ? { tool: WEB, args: { url: url.trim() } } : { tool, args };
      }
      const input: ScheduleInput = {
        title: title.trim(),
        instruction: instruction.trim(),
        filter: watch ? filter.trim() : "",
        timing,
        source,
        ...(projectId ? { projectId } : {}),
        notify,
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
      {!schedule && (
        <Tabs
          value={does}
          onChange={chooseDoes}
          options={[
            { value: "routine", label: "Routine" },
            { value: "watch", label: "Watch" },
          ]}
        />
      )}
      <Field label="Title">
        {(id, d) => (
          <TextInput id={id} aria-describedby={d} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={watch ? "Status page" : "Morning brief"} required maxLength={MAX_TITLE} />
        )}
      </Field>
      {(projects.data?.length ?? 0) > 1 && <Field label="Project">{(id) => <ProjectPicker id={id} value={projectId ?? ""} onChange={setProjectId} projects={projects.data!} />}</Field>}
      {watch && (
        <>
          <Field label="Source" hint={tool === WEB ? "Each change to the page counts as new." : "Each new item in the result counts as new."}>
            {(id) => <Select id={id} value={tool} onChange={chooseTool} groups={[{ label: "Web", options: [{ value: WEB, label: "Web page" }] }, ...sources]} />}
          </Field>
          {tool === WEB && (
            <Field label="Address">
              {(id) => (
                <TextInput id={id} type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/status" required className="font-mono text-2" />
              )}
            </Field>
          )}
          <Field label="Only when" hint="Optional. Empty: every change counts.">
            {(id, d) => (
              <textarea
                id={id}
                aria-describedby={d}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="The status is no longer operational"
                className={area}
                maxLength={MAX_FILTER}
              />
            )}
          </Field>
        </>
      )}
      <Field label={watch ? "Then do" : "What to do"} hint={watch ? "Optional. Empty: matches are posted to Home as they are." : undefined}>
        {(id, d) => (
          <textarea
            id={id}
            aria-describedby={d}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder={watch ? "Say what changed in one line" : "Summarize my calendar and anything due today"}
            required={!watch}
            className={area}
            maxLength={MAX_INSTRUCTION}
          />
        )}
      </Field>
      <WhenFields value={w} onChange={setW} repeatOnly={watch} />
      {/* biome-ignore lint/a11y/noLabelWithoutControl: Switch renders its control inside the label */}
      <label className="flex items-center justify-between gap-3 text-3">
        Send a notification for each post
        <Switch checked={notify} onChange={setNotify} label="Send a notification for each post" />
      </label>
      <FormError error={save.error} />
      <div className="flex justify-end gap-2">
        <Button variant="quiet" onClick={onDone}>
          Cancel
        </Button>
        <Button variant="primary" type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving" : schedule ? "Save" : "Schedule"}
        </Button>
      </div>
    </form>
  );
}
