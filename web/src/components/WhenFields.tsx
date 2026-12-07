// When a scheduled run runs: once or repeating, with the next three runs from the server.
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { WakeSchedule } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { clock } from "../lib/time.ts";
import { WEEKDAYS, WHEN_OPTIONS, toSchedule, type When, type WhenState } from "../lib/schedule.ts";
import { Field, Select, TextInput } from "./Form.tsx";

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

/** `repeatOnly`: a watch, which has no one-off run. */
export function WhenFields({ value: w, onChange: setW, repeatOnly }: { value: WhenState; onChange: (w: WhenState) => void; repeatOnly?: boolean }) {
  const options = WHEN_OPTIONS.filter((o) => !repeatOnly || o.value !== "once");
  const once = w.when === "once";
  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <Field label="When">{(id) => <Select id={id} value={w.when} onChange={(v) => setW({ ...w, when: v as When })} groups={[{ label: "", options }]} />}</Field>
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
      <Preview schedule={toSchedule(w)} />
    </div>
  );
}
