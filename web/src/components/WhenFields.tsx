// When a scheduled run runs: once or repeating, with the next three runs from the server.
import { useQuery } from "@tanstack/react-query";
import { MAX_EVERY, RECOMMENDED_LIMITS, type Timing } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { useDebounced } from "../lib/hooks.ts";
import { useSettings } from "../lib/ownership.ts";
import { clock, useZone } from "../lib/time.ts";
import { WEEKDAYS, WHEN_OPTIONS, toTiming, type When, type WhenState } from "../lib/timing.ts";
import { Field, Select, TextInput, FormError } from "./Form.tsx";

/** The next three runs of a schedule, from the server, which knows the saved time zone. */
function Preview({ timing }: { timing: Timing | null }) {
  const shown = useDebounced(timing);
  const zone = useZone();
  const q = useQuery({ queryKey: ["schedule", shown], queryFn: () => api.previewTiming(shown!), enabled: !!shown, staleTime: 30_000 });
  if (!shown || !q.data) return null;
  if ("error" in q.data) return <FormError error={q.data.error} />;
  return (
    <div className="text-2 text-ink-2">
      <p>{q.data.text}</p>
      <ul aria-label="Next runs" className="mt-1 grid gap-0.5 font-mono text-1 text-ink-3 tabular-nums">
        {q.data.next.map((at) => (
          <li key={at}>{clock(at, zone)}</li>
        ))}
      </ul>
    </div>
  );
}

/** `only`: a source is re-read on a repeat; a schedule that continues a task runs once. */
export function WhenFields({ value: w, onChange: setW, only }: { value: WhenState; onChange: (w: WhenState) => void; only?: "repeat" | "once" }) {
  const every = useSettings().data?.values.everyMinutes ?? RECOMMENDED_LIMITS.everyMinutes;
  // A preset shorter than Settings, Limits allows would only fail on save.
  const options = WHEN_OPTIONS.filter((o) => (only === "once" ? o.value === "once" : (only !== "repeat" || o.value !== "once") && (o.value === w.when || !(Number(o.value) < every))));
  const once = w.when === "once";
  const zone = useZone();
  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <Field label="When">{(id) => <Select id={id} value={w.when} onChange={(v) => setW({ ...w, when: v as When })} options={options} />}</Field>
        {once && <Field label="At">{(id) => <TextInput id={id} type="datetime-local" value={w.at} onChange={(e) => setW({ ...w, at: e.target.value })} required />}</Field>}
        {w.when === "weekly" && (
          <Field label="On">{(id) => <Select id={id} value={w.weekday} onChange={(v) => setW({ ...w, weekday: v })} options={WEEKDAYS.map((d, i) => ({ value: String(i), label: d }))} />}</Field>
        )}
        {(w.when === "daily" || w.when === "weekdays" || w.when === "weekly") && (
          <Field label="At">{(id) => <TextInput id={id} type="time" value={w.time} onChange={(e) => setW({ ...w, time: e.target.value })} required />}</Field>
        )}
        {w.when === "minutes" && (
          <Field label="Minutes" hint={`From ${every} to ${MAX_EVERY.toLocaleString("en")}.`}>
            {(id, d) => (
              <TextInput
                id={id}
                aria-describedby={d}
                type="number"
                min={every}
                max={MAX_EVERY}
                step={1}
                inputMode="numeric"
                value={w.minutes}
                onChange={(e) => setW({ ...w, minutes: e.target.value })}
                required
              />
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
      <Preview timing={toTiming(w, zone)} />
    </div>
  );
}
