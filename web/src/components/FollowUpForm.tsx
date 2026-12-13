// A follow-up: what to do in this task later, once or repeating, and the task's other follow-ups.
import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { MAX_INSTRUCTION, MAX_TITLE, type ScheduleSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { area } from "../lib/control.ts";
import { clock, useZone } from "../lib/time.ts";
import { initialWhen, toTiming } from "../lib/timing.ts";
import { Button, Field, FormError } from "./Form.tsx";
import { WhenFields } from "./WhenFields.tsx";

/** A title from the instruction's first line, as the Scheduled list shows it. */
const titleOf = (text: string) => {
  const line = text.trim().split("\n")[0]!.replace(/\s+/g, " ");
  return line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1)}…` : line;
};

export function FollowUpForm({ taskId, schedule, onDone }: { taskId: string; schedule?: ScheduleSummary; onDone: () => void }) {
  const qc = useQueryClient();
  const schedules = useQuery({ queryKey: ["schedules"], queryFn: api.schedules });
  const [instruction, setInstruction] = useState(schedule?.instruction ?? "");
  const zone = useZone();
  const [w, setW] = useState(() => initialWhen(schedule?.timing, "once", zone));
  const others = (schedules.data ?? []).filter((x) => x.targetTaskId === taskId && x.enabled && x.id !== schedule?.id);

  const save = useMutation({
    mutationFn: async () => {
      const timing = toTiming(w, zone);
      if (!timing) throw new Error("Choose when it runs.");
      const input = { title: titleOf(instruction), instruction: instruction.trim(), timing, targetTaskId: taskId };
      if (schedule) await api.updateSchedule(schedule.id, input);
      else await api.createSchedule(input);
      await qc.invalidateQueries({ queryKey: ["schedules"] });
      onDone();
    },
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      await api.deleteSchedule(id);
      await qc.invalidateQueries({ queryKey: ["schedules"] });
    },
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    remove.reset();
    save.mutate();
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
            maxLength={MAX_INSTRUCTION}
          />
        )}
      </Field>
      <WhenFields value={w} onChange={setW} />
      {others.length > 0 && (
        <section>
          <h3 className="mb-1 text-2 font-medium text-ink-2">Also set for this task</h3>
          <ul className="grid gap-1">
            {others.map((x) => (
              <li key={x.id} className="flex items-center gap-2 text-2">
                <span className="min-w-0 flex-1 truncate text-ink-2" title={x.instruction}>
                  {x.title}
                </span>
                <span className="font-mono text-1 text-ink-3 tabular-nums">{x.nextAt ? clock(x.nextAt, zone) : x.timingText}</span>
                <button type="button" aria-label={`Delete ${x.title}`} onClick={() => remove.mutate(x.id)} className="press inline-flex size-7 items-center justify-center rounded-1 text-ink-3">
                  <Trash2 size={14} strokeWidth={1.75} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <FormError error={save.error ?? remove.error} />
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
