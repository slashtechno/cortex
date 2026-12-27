// A follow-up: what to do in this task later, once.
import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { MAX_INSTRUCTION, MAX_TITLE, clip, type ScheduleSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { useZone } from "../lib/time.ts";
import { initialWhen, toTiming } from "../lib/timing.ts";
import { Field, FormActions, FormError, TextArea } from "./Form.tsx";
import { WhenFields } from "./WhenFields.tsx";

/** A title from the instruction's first line, as the Scheduled list shows it. */
const titleOf = (text: string) => {
  return clip(text.trim().split("\n")[0]!.replace(/\s+/g, " "), MAX_TITLE);
};

export function FollowUpForm({ taskId, schedule, onDone }: { taskId: string; schedule?: ScheduleSummary; onDone: () => void }) {
  const [instruction, setInstruction] = useState(schedule?.instruction ?? "");
  const zone = useZone();
  const [w, setW] = useState(() => initialWhen(schedule?.timing, "once", zone));

  const save = useMutation({
    mutationFn: async () => {
      const timing = toTiming(w, zone);
      if (!timing) throw new Error("Choose when it runs.");
      // A title that did not come from the old instruction is kept.
      const title = schedule && schedule.title !== titleOf(schedule.instruction) ? schedule.title : titleOf(instruction);
      const input = { title, instruction: instruction.trim(), timing, targetTaskId: taskId };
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
      <FormError error={save.error} />
      <FormActions submit={schedule ? "Save" : "Schedule"} busy="Saving" pending={save.isPending} onCancel={onDone} />
    </form>
  );
}
