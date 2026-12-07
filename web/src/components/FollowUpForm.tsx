// A follow-up: what to do in this task later, once or repeating, and the task's other follow-ups.
import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import type { WakeSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { area } from "../lib/control.ts";
import { clock } from "../lib/time.ts";
import { initialWhen, toSchedule } from "../lib/schedule.ts";
import { Button, Field, errorText } from "./Form.tsx";
import { WhenFields } from "./WhenFields.tsx";

/** A title from the instruction's first line, as the Scheduled list shows it. */
const titleOf = (text: string) => {
  const line = text.trim().split("\n")[0]!.replace(/\s+/g, " ");
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
};

export function FollowUpForm({ taskId, wake, onDone }: { taskId: string; wake?: WakeSummary; onDone: () => void }) {
  const qc = useQueryClient();
  const wakes = useQuery({ queryKey: ["wakes"], queryFn: api.wakes });
  const [instruction, setInstruction] = useState(wake?.instruction ?? "");
  const [w, setW] = useState(() => initialWhen(wake?.schedule, "once"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const others = (wakes.data ?? []).filter((x) => x.targetTaskId === taskId && x.enabled && x.id !== wake?.id);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const schedule = toSchedule(w);
    if (!schedule) return setError("Choose when it runs.");
    const input = { title: titleOf(instruction), instruction: instruction.trim(), schedule, targetTaskId: taskId };
    setBusy(true);
    try {
      if (wake) await api.updateWake(wake.id, input);
      else await api.createWake(input);
      await qc.invalidateQueries({ queryKey: ["wakes"] });
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    try {
      await api.deleteWake(id);
      await qc.invalidateQueries({ queryKey: ["wakes"] });
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <Field label="What to do">
        {(id, d) => (
          <textarea
            id={id}
            aria-describedby={d}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder="Check whether the build finished"
            required
            className={area}
            maxLength={4000}
          />
        )}
      </Field>
      <WhenFields value={w} onChange={setW} />
      {others.length > 0 && (
        <section>
          <h3 className="mb-1 font-mono text-1 text-ink-3">also set for this task</h3>
          <ul className="grid gap-1">
            {others.map((x) => (
              <li key={x.id} className="flex items-center gap-2 text-2">
                <span className="min-w-0 flex-1 truncate text-ink-2" title={x.instruction}>
                  {x.title}
                </span>
                <span className="font-mono text-1 text-ink-3 tabular-nums">{x.nextAt ? clock(x.nextAt) : x.scheduleText}</span>
                <button type="button" aria-label={`Delete ${x.title}`} onClick={() => void remove(x.id)} className="press inline-flex size-7 items-center justify-center rounded-1 text-ink-3">
                  <Trash2 size={14} strokeWidth={1.75} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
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
