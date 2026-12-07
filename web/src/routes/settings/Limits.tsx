// Settings, Limits: runs, context, memory, background work, apps and storage. Each shows its recommended value and warns past it.
import { Fragment, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import type { Settings as Values } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { SectionTitle } from "../../components/Page.tsx";
import { useToast } from "../../components/Toaster.tsx";

export type Field = { key: keyof Values; label: string; unit: string; detail?: string };

const GROUPS: { title: string; fields: Field[] }[] = [
  {
    title: "runs",
    fields: [
      { key: "maxSteps", label: "Model steps per run", unit: "steps", detail: "0 is no limit. A run repeating itself still stops." },
      { key: "commandSeconds", label: "Foreground command time", unit: "s", detail: "Then it keeps running as a background job." },
      { key: "scanFiles", label: "Files checked for changes", unit: "files", detail: "A bigger folder lists no changed files. 0 turns it off." },
      { key: "reviewerSeconds", label: "Reviewer time", unit: "s", detail: "Past it, Auto asks." },
    ],
  },
  {
    title: "context",
    fields: [
      { key: "compactAt", label: "Compact the context past", unit: "%", detail: "Of the model's window." },
      { key: "resultShare", label: "One tool result, at most", unit: "%", detail: "Of the window. The rest is saved to a file." },
      { key: "resultChars", label: "One tool result, at most", unit: "chars", detail: "Whatever the window." },
      { key: "hostedWindow", label: "Window when unknown", unit: "tokens", detail: "Used when the provider does not report a model's window." },
    ],
  },
  {
    title: "memory",
    fields: [{ key: "memoryTokens", label: "Notes loaded into a new task", unit: "tokens", detail: "Estimated at four characters a token; small windows get less." }],
  },
  {
    title: "background work",
    fields: [
      { key: "jobsPerTask", label: "Background jobs per task", unit: "jobs", detail: "More still start, with a warning." },
      { key: "jobMinutes", label: "Job runtime", unit: "min", detail: "Longer jobs are flagged in Activity." },
      { key: "jobLogMb", label: "Job log size", unit: "MB", detail: "Larger logs are flagged in Activity." },
      { key: "jobRunsInARow", label: "Runs from finished jobs, in a row", unit: "runs", detail: "Then the task waits for your reply." },
      { key: "watchItems", label: "New items per watch check", unit: "items", detail: "The rest wait for the next check." },
      { key: "stageHours", label: "Staged actions wait", unit: "h", detail: "Then they expire without running." },
    ],
  },
  { title: "apps", fields: [{ key: "appDays", label: "Keep apps running for", unit: "days", detail: "Counted from Start or Extend in Activity." }] },
  {
    title: "storage",
    fields: [
      { key: "trashDays", label: "Keep Trash for", unit: "days", detail: "Older items are removed for good." },
      { key: "jobDays", label: "Keep finished jobs for", unit: "days", detail: "Then they leave Activity." },
      { key: "backupsKept", label: "Nightly backups kept", unit: "backups" },
    ],
  },
];
const FIELDS = GROUPS.flatMap((g) => g.fields);

export function NumberField({ f, value, recommended, min = 1, max, onChange }: { f: Field; value: string; recommended: number; min?: number; max?: number; onChange: (v: string) => void }) {
  const n = Number(value);
  const id = `setting-${f.key}`;
  // A recommended 0 means no limit, so any number is a choice, not an overshoot.
  const over = recommended > 0 && value !== "" && Number.isFinite(n) && n > recommended;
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
        <span className="w-14 font-mono text-1 text-ink-3">{f.unit}</span>
      </div>
      <p id={`${id}-rec`} className="font-mono text-1 text-ink-3 sm:col-span-2">
        recommended {recommended}
        {over && (
          <span className="ml-2 inline-flex items-center gap-1 font-sans text-2 text-signal-ink">
            <TriangleAlert size={14} strokeWidth={1.75} aria-hidden /> Above the recommended value
          </span>
        )}
      </p>
    </div>
  );
}

export function Limits() {
  const qc = useQueryClient();
  const toast = useToast();
  const settings = useQuery({ queryKey: ["settings"], queryFn: api.settings });
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (settings.data) setDraft(Object.fromEntries(Object.entries(settings.data.values).map(([k, v]) => [k, String(v)])));
  }, [settings.data]);
  const s = settings.data;
  const dirty = !!s && Object.entries(draft).some(([k, v]) => String(s.values[k as keyof Values]) !== v);

  async function save() {
    if (!s) return;
    setBusy(true);
    setError(null);
    try {
      const patch = Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, Number(v)]));
      for (const [k, v] of Object.entries(patch)) {
        const b = s.bounds[k as keyof Values];
        if (!Number.isInteger(v) || v < b.min || v > b.max) throw new Error(`${FIELDS.find((f) => f.key === k)?.label ?? k} must be a whole number from ${b.min} to ${b.max}.`);
      }
      qc.setQueryData(["settings"], await api.saveSettings(patch));
      toast.add({ title: "Settings saved" });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const field = (f: Field) =>
    s && (
      <NumberField
        key={f.key}
        f={f}
        value={draft[f.key] ?? ""}
        recommended={s.recommended[f.key]}
        min={s.bounds[f.key].min}
        max={s.bounds[f.key].max}
        onChange={(v) => setDraft({ ...draft, [f.key]: v })}
      />
    );
  return (
    <>
      {settings.error && (
        <p role="alert" className="text-2 text-fail">
          {settings.error.message}
        </p>
      )}
      {!s && !settings.error && <p className="text-2 text-ink-3">Loading</p>}
      {s && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {GROUPS.map((g) => (
            <Fragment key={g.title}>
              <SectionTitle>{g.title}</SectionTitle>
              {g.fields.map(field)}
            </Fragment>
          ))}
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button type="submit" disabled={!dirty || busy} className="h-9 rounded-1 bg-ink px-4 text-3 font-medium text-paper disabled:opacity-40">
              {busy ? "Saving" : "Save"}
            </button>
            {dirty && !busy && (
              <button type="button" onClick={() => setDraft(Object.fromEntries(Object.entries(s.values).map(([k, v]) => [k, String(v)])))} className="press h-9 rounded-1 px-3 text-3 text-ink-2">
                Discard changes
              </button>
            )}
            {error && (
              <p role="alert" className="text-2 text-fail">
                {error}
              </p>
            )}
          </div>
        </form>
      )}
    </>
  );
}
