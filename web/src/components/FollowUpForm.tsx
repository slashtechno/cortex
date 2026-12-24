// A follow-up: what to do in this task later, once, and the task's other follow-ups.
import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { MAX_INSTRUCTION, MAX_TITLE, clip, type ScheduleSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { clock, useZone } from "../lib/time.ts";
import { initialWhen, toTiming } from "../lib/timing.ts";
import { Confirm } from "./Confirm.tsx";
import { Field, FormActions, FormError, IconButton, TextArea } from "./Form.tsx";
import { WhenFields } from "./WhenFields.tsx";

/** A title from the instruction's first line, as the Scheduled list shows it. */
const titleOf = (text: string) => {
  return clip(text.trim().split("\n")[0]!.replace(/\s+/g, " "), MAX_TITLE);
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
      // A title that did not come from the old instruction is kept.
      const title = schedule && schedule.title !== titleOf(schedule.instruction) ? schedule.title : titleOf(instruction);
      const input = { title, instruction: instruction.trim(), timing, targetTaskId: taskId };
      if (schedule) await api.updateSchedule(schedule.id, input);
      else await api.createSchedule(input);
      await qc.invalidateQueries({ queryKey: ["schedules"] });
      onDone();
    },
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate();
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <Field label="What to do">
        {(id, d) => (
          <TextArea
            id={id}
            aria-describedby={d}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder="Check whether the build finished"
            required
            maxLength={MAX_INSTRUCTION}
          />
        )}
      </Field>
      <WhenFields value={w} onChange={setW} only="once" />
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
                <Confirm
                  trigger={<IconButton icon={Trash2} label={`Delete ${x.title}`} size="sm" className="text-fail" />}
                  title="Delete follow-up"
                  path={x.title}
                  detail="Stops it for good. This task stays."
                  action="Delete"
                  onConfirm={async () => {
                    await api.deleteSchedule(x.id);
                    await qc.invalidateQueries({ queryKey: ["schedules"] });
                  }}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
      <FormError error={save.error} />
      <FormActions submit={schedule ? "Save" : "Schedule"} busy="Saving" pending={save.isPending} onCancel={onDone} />
    </form>
  );
}
