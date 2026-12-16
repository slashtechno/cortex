// Settings, Limits: runs, context, memory, background work, apps and storage. Each shows its recommended value.
import { Fragment, useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RECOMMENDED_LIMITS, type SettingsState, type Settings as Values } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { SectionTitle, Loading } from "../../components/Page.tsx";
import { useToast } from "../../components/Toaster.tsx";
import { FormError } from "../../components/Form.tsx";
import { useSettings } from "../../lib/ownership.ts";

export type Field = { key: keyof Values; label: string; unit: string; detail?: string };

const GROUPS: { title: string; fields: Field[] }[] = [
  {
    title: "Runs",
    fields: [
      { key: "maxSteps", label: "Model steps per run", unit: "steps", detail: "0 is no limit. A run repeating itself still stops." },
      { key: "commandSeconds", label: "Foreground command time", unit: "s", detail: "Then it keeps running as a background job." },
      { key: "reviewerSeconds", label: "Reviewer time", unit: "s", detail: "Past it, Auto asks." },
    ],
  },
  {
    title: "Context",
    fields: [
      { key: "compactAt", label: "Compact the context past", unit: "%", detail: "Of the model's window." },
      { key: "resultShare", label: "One tool result, at most", unit: "%", detail: "Of the window. The rest is saved to a file." },
      { key: "hostedWindow", label: "Window when unknown", unit: "tokens", detail: "Used when the provider does not report a model's window." },
      { key: "compactMinutes", label: "Compaction time", unit: "min", detail: "For the background model. A laptop CPU needs about 10." },
    ],
  },
  {
    title: "Memory",
    fields: [{ key: "memoryTokens", label: "Notes loaded into a new task", unit: "tokens", detail: "Estimated at four characters a token." }],
  },
  {
    title: "Background work",
    fields: [{ key: "jobRunsInARow", label: "Runs from jobs and other tasks, in a row", unit: "runs", detail: "Then the task waits for your reply." }],
  },
  {
    title: "Schedules",
    fields: [
      { key: "everyMinutes", label: "Shortest repeat", unit: "min", detail: "Cron schedules too." },
      { key: "noticeSeconds", label: "Judging one new item", unit: "s", detail: "For a schedule with Only when. Past it, the run fails." },
      { key: "calendarMb", label: "Calendar file size", unit: "MB", detail: "Of a calendar link's .ics file." },
      { key: "runDays", label: "Keep unanswered runs for", unit: "days", detail: "A run you never wrote in is then deleted." },
    ],
  },
  {
    title: "Files and browser",
    fields: [
      { key: "uploadMb", label: "One file, at most", unit: "MB", detail: "Uploads, and files the browser moves." },
      { key: "attachments", label: "Files per message", unit: "files" },
      { key: "browserIdleMinutes", label: "Keep an unused browser open", unit: "min", detail: "Closing it signs out of sites." },
    ],
  },
  { title: "Apps", fields: [{ key: "appDays", label: "Keep apps running for", unit: "days", detail: "Counted from Start or Extend under Apps in Tasks." }] },
  {
    title: "Storage",
    fields: [
      { key: "trashDays", label: "Keep Trash for", unit: "days", detail: "Older items are removed for good." },
      { key: "backupsKept", label: "Nightly backups kept", unit: "backups" },
      { key: "volumeWarnPct", label: "Warn when the disk is past", unit: "% full" },
    ],
  },
];
const FIELDS = GROUPS.flatMap((g) => g.fields);

function NumberField({ f, value, recommended, min = 1, max, onChange }: { f: Field; value: string; recommended: number; min?: number; max?: number; onChange: (v: string) => void }) {
  const id = `setting-${f.key}`;
  return (
    <div className="grid gap-x-6 gap-y-1 border-b border-rule py-3 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="min-w-0">
        <label htmlFor={id} className="text-3 text-ink">
          {f.label}
        </label>
        {f.detail && <p className="text-2 text-ink-3">{f.detail}</p>}
      </div>
      <div className="flex items-center gap-2 sm:justify-end">
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={1}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-describedby={`${id}-rec`}
          className="h-8 w-24 rounded-1 border border-rule-strong bg-raised px-2 text-right font-mono text-2 text-ink tabular-nums outline-none focus:border-ink"
        />
        <span className="w-14 text-2 text-ink-3">{f.unit}</span>
      </div>
      <p id={`${id}-rec`} className="text-2 text-ink-3 tabular-nums sm:col-span-2">
        Recommended {recommended}
      </p>
    </div>
  );
}

export function Limits() {
  const qc = useQueryClient();
  const toast = useToast();
  const settings = useSettings();
  const [draft, setDraft] = useState<Record<string, string>>({});
  useEffect(() => {
    if (settings.data) setDraft(Object.fromEntries(Object.entries(settings.data.values).map(([k, v]) => [k, String(v)])));
  }, [settings.data]);
  const s = settings.data;
  const dirty = !!s && Object.entries(draft).some(([k, v]) => String(s.values[k as keyof Values]) !== v);

  const save = useMutation({
    mutationFn: async (s: SettingsState) => {
      const patch = Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, Number(v)]));
      for (const [k, v] of Object.entries(patch)) {
        const b = s.bounds[k as keyof Values];
        if (!Number.isInteger(v) || v < b.min || v > b.max) throw new Error(`${FIELDS.find((f) => f.key === k)?.label ?? k} must be a whole number from ${b.min} to ${b.max}.`);
      }
      return api.saveSettings(patch);
    },
    onSuccess: (saved) => {
      qc.setQueryData(["settings"], saved);
      // Storage shows the volume warning.
      void qc.invalidateQueries({ queryKey: ["storage"] });
      toast.add({ title: "Settings saved" });
    },
  });

  const field = (f: Field) =>
    s && (
      <NumberField
        key={f.key}
        f={f}
        value={draft[f.key] ?? ""}
        recommended={RECOMMENDED_LIMITS[f.key]}
        min={s.bounds[f.key].min}
        max={s.bounds[f.key].max}
        onChange={(v) => setDraft({ ...draft, [f.key]: v })}
      />
    );
  return (
    <>
      <FormError error={settings.error} />
      {!s && !settings.error && <Loading />}
      {s && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(s);
          }}
        >
          {GROUPS.map((g) => (
            <Fragment key={g.title}>
              <SectionTitle>{g.title}</SectionTitle>
              {g.fields.map(field)}
            </Fragment>
          ))}
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button type="submit" disabled={!dirty || save.isPending} className="h-9 rounded-1 bg-ink px-4 text-3 font-medium text-paper disabled:opacity-40">
              {save.isPending ? "Saving" : "Save"}
            </button>
            {dirty && !save.isPending && (
              <button type="button" onClick={() => setDraft(Object.fromEntries(Object.entries(s.values).map(([k, v]) => [k, String(v)])))} className="press h-9 rounded-1 px-3 text-3 text-ink-2">
                Discard changes
              </button>
            )}
            <FormError error={save.error} />
          </div>
        </form>
      )}
    </>
  );
}
