// Settings, Limits: background work and how long Trash keeps things. Each shows its recommended value and warns past it.
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import type { Settings as Values } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { SectionTitle } from "../../components/Page.tsx";
import { useToast } from "../../components/Toaster.tsx";

export type Field = { key: keyof Values; label: string; unit: string; detail: string };

const LIMITS: Field[] = [
  { key: "jobsPerTask", label: "Background jobs per task", unit: "jobs", detail: "Starting more still works, with a warning in the tool result." },
  { key: "jobMinutes", label: "Job runtime", unit: "min", detail: "Jobs running longer are flagged in Activity." },
  { key: "jobLogMb", label: "Job log size", unit: "MB", detail: "Larger logs are flagged in Activity." },
  { key: "jobRunsInARow", label: "Runs started by jobs in a row", unit: "runs", detail: "After this many, a finished job or child task waits for your reply before the task runs again." },
];
const TRASH: Field[] = [{ key: "trashDays", label: "Keep Trash for", unit: "days", detail: "Older items are removed for good." }];
const APPS: Field[] = [
  { key: "appDays", label: "Keep apps running for", unit: "days", detail: "An app stops this long after it starts or is extended. Start or Extend in Activity gives it this long again." },
];

export function NumberField({ f, value, recommended, onChange }: { f: Field; value: string; recommended: number; onChange: (v: string) => void }) {
  const n = Number(value);
  const id = `setting-${f.key}`;
  const over = value !== "" && Number.isFinite(n) && n > recommended;
  return (
    <div className="grid gap-x-6 gap-y-1 border-b border-rule py-3 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="min-w-0">
        <label htmlFor={id} className="text-3 text-ink">
          {f.label}
        </label>
        <p className="text-2 text-ink-3">{f.detail}</p>
      </div>
      <div className="flex items-center gap-2 sm:justify-end">
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={1}
          step={1}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-describedby={`${id}-rec`}
          className="h-8 w-24 rounded-1 border border-rule-strong bg-raised px-2 text-right font-mono text-2 text-ink tabular-nums outline-none focus:border-ink"
        />
        <span className="w-10 font-mono text-1 text-ink-3">{f.unit}</span>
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
    setBusy(true);
    setError(null);
    try {
      const patch = Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, Number(v)]));
      for (const [k, v] of Object.entries(patch))
        if (!Number.isInteger(v) || v < 1) throw new Error(`${[...LIMITS, ...APPS, ...TRASH].find((f) => f.key === k)?.label ?? k} must be a whole number of at least 1.`);
      qc.setQueryData(["settings"], await api.saveSettings(patch));
      toast.add({ title: "Settings saved" });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const field = (f: Field) => s && <NumberField key={f.key} f={f} value={draft[f.key] ?? ""} recommended={s.recommended[f.key]} onChange={(v) => setDraft({ ...draft, [f.key]: v })} />;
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
          <SectionTitle>background work</SectionTitle>
          {LIMITS.map(field)}
          <SectionTitle>apps</SectionTitle>
          {APPS.map(field)}
          <SectionTitle>trash</SectionTitle>
          {TRASH.map(field)}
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
