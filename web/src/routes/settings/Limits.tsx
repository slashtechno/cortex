// Settings, Limits: runs, context, memories, background work and storage. Each shows its recommended value.
import { Fragment, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { LIMITS, RECOMMENDED_LIMITS, type Settings as Values } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { SectionTitle, LoadState } from "../../components/Page.tsx";
import { useToast } from "../../components/Toaster.tsx";
import { FormActions, FormError, TextInput } from "../../components/Form.tsx";
import { useSettings } from "../../lib/ownership.ts";

type Key = keyof Values;
const GROUPS = Object.entries(Object.groupBy(Object.keys(LIMITS) as Key[], (k) => LIMITS[k].group));

function NumberField({ k, value, recommended, min = 1, max, onChange }: { k: Key; value: string; recommended: number; min?: number; max?: number; onChange: (v: string) => void }) {
  const f = LIMITS[k];
  const id = `setting-${k}`;
  const canTurnOff = min === 0;
  const advised = canTurnOff && !recommended ? "Recommended: no limit" : `Recommended ${recommended.toLocaleString("en")}${f.unit.startsWith("%") ? "" : " "}${f.unit}`;
  return (
    <div className="grid gap-x-6 gap-y-1 border-b border-rule py-3 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="min-w-0">
        <label htmlFor={id} className="text-3 text-ink">
          {f.label}
        </label>
        <p id={`${id}-rec`} className="text-2 text-ink-3 tabular-nums">
          {f.detail && `${f.detail} `}
          {canTurnOff && "0 is no limit. "}
          {Number(value) === recommended && value ? (
            `${advised}.`
          ) : (
            <button type="button" title="Use the recommended value" onClick={() => onChange(String(recommended))} className="press hit rounded-1 text-ink-2 underline underline-offset-2">
              {advised}
            </button>
          )}
        </p>
      </div>
      <div className="flex items-center gap-2 sm:justify-end">
        <TextInput
          id={id}
          type="number"
          mono
          required
          min={min}
          max={max}
          step={1}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-describedby={`${id}-rec`}
          className="h-8 w-24 px-2 text-right tabular-nums"
        />
        <span className="w-16 text-2 text-ink-3">{f.unit}</span>
      </div>
    </div>
  );
}

export function Limits() {
  const qc = useQueryClient();
  const toast = useToast();
  const settings = useSettings();
  // Only what the user changed; every other field shows the saved value.
  const [draft, setDraft] = useState<Partial<Record<Key, string>>>({});
  const s = settings.data;
  const dirty = !!s && Object.entries(draft).some(([k, v]) => String(s.values[k as Key]) !== v);

  const save = useMutation({
    mutationFn: () => api.saveSettings(Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, Number(v)]))),
    onSuccess: (saved) => {
      qc.setQueryData(["settings"], saved);
      setDraft({});
      // Storage shows the volume warning.
      void qc.invalidateQueries({ queryKey: ["storage"] });
      toast.add({ title: "Settings saved" });
    },
  });

  const field = (k: Key) =>
    s && (
      <NumberField
        key={k}
        k={k}
        value={draft[k] ?? String(s.values[k])}
        recommended={RECOMMENDED_LIMITS[k]}
        min={s.bounds[k].min}
        max={s.bounds[k].max}
        onChange={(v) => setDraft({ ...draft, [k]: v })}
      />
    );
  return (
    <>
      <LoadState of={settings} />
      {s && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          {GROUPS.map(([title, keys]) => (
            <Fragment key={title}>
              <SectionTitle>{title}</SectionTitle>
              {keys!.map(field)}
            </Fragment>
          ))}
          {(dirty || save.error) && (
            <div className="sticky bottom-0 border-t border-rule bg-paper py-3">
              <FormActions submit="Save" busy="Saving" pending={save.isPending} disabled={!dirty} onCancel={() => (setDraft({}), save.reset())} note={<FormError error={save.error} />} />
            </div>
          )}
        </form>
      )}
    </>
  );
}
