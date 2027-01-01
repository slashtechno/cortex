import { Chip, Group, Stack, Text, Textarea, TextInput } from "@mantine/core";
import { DateInput, TimePicker } from "@mantine/dates";
import { useInputState } from "@mantine/hooks";
import dayjs from "dayjs";
import { Box as BoxIcon, MessageSquare } from "lucide-react";
import { useState } from "react";
import { nextTime } from "../../../server/schedules/timing.ts";
import type { Defaults } from "../../../server/sessions/defaults.ts";
import { zoneNamed } from "../../../server/zones.ts";
import { shortPath, usualFolder } from "../box/choose-folder.tsx";
import { Choose } from "../components/choose.tsx";
import { FormDialog } from "../components/dialogs.tsx";
import { Picker } from "../components/picker.tsx";
import { StartFields } from "../components/start-fields.tsx";
import {
  api,
  type Schedule,
  type Session,
  send,
  useBoxes,
  useMe,
  useSessions,
  useStart,
} from "../lib/api.ts";
import { browserZone, fullTime } from "../lib/time.ts";
import { fromTiming, type Timing, toTiming } from "./timing-form.ts";

const newSession = "new";

/** Creates or changes a schedule. Given a session, the new one goes on in it. */
export function ScheduleDialog(props: { schedule?: Schedule; session?: Session; onClose: () => void }) {
  const sessions = (useSessions().data ?? []).filter(
    ({ id, archived }) => !archived || id === props.schedule?.session_id,
  );
  const boxes = useBoxes().data ?? [];
  const from = props.schedule?.start;
  const [text, setText] = useInputState(props.schedule?.text ?? "");
  const [timing, setTiming] = useState<Timing>(() => fromTiming(props.schedule?.timing ?? "0 9 * * *"));
  const [target, setTarget] = useState(props.schedule?.session_id ?? props.session?.id ?? newSession);
  const [chosenBox, setBox] = useState(from?.box ?? props.session?.box);
  const [own, setOwn] = useState<Defaults>({ mode: from?.mode, model: from?.model });
  const box = chosenBox ?? boxes[0]?.name ?? null;
  const start = useStart(box);
  const model = own.model ?? start?.model;
  const folder = box === from?.box ? from.folder : usualFolder;
  const me = useMe().data!;
  const time_zone = props.schedule?.time_zone ?? me.timeZone;
  const session = sessions.find(({ id }) => id === target);

  return (
    <FormDialog
      title={props.schedule ? "Edit schedule" : "New schedule"}
      button={props.schedule ? "Save" : "Create"}
      onClose={props.onClose}
      disabled={!text.trim() || (!session && !(box && model && start))}
      onSubmit={() => {
        const json = {
          text,
          timing: toTiming(timing),
          time_zone,
          ...(session
            ? { session_id: session.id, start: null }
            : {
                session_id: null,
                start: { box: box!, folder, ...own },
              }),
        };
        return props.schedule
          ? send(api.schedules[":id"].$put({ param: { id: props.schedule.id }, json }))
          : send(api.schedules.$post({ json }));
      }}
    >
      <Textarea
        label="What should be done?"
        autosize
        minRows={2}
        maxRows={10}
        value={text}
        onChange={setText}
        data-autofocus
      />
      <TimingFields timing={timing} onChange={setTiming} />
      <NextTime timing={timing} timeZone={time_zone} />
      <Stack gap={4}>
        <Text size="sm" fw={500}>
          Where
        </Text>
        <Group gap="xs">
          <Picker
            label="Choose a session"
            icon={MessageSquare}
            choices={[
              { value: newSession, label: "A new session each time" },
              ...sessions.map(({ id, title, box }) => ({
                value: id,
                label: title,
                group: `Go on in a session in ${box}`,
              })),
            ]}
            value={target}
            onChange={setTarget}
          />
          {!session && (
            <Picker
              label="Choose a box"
              icon={BoxIcon}
              choices={boxes.map(({ name }) => ({ value: name, label: name }))}
              value={box}
              onChange={setBox}
            />
          )}
        </Group>
        {!session && folder !== usualFolder && (
          <Text size="xs" c="dimmed">
            In {shortPath(folder)}
          </Text>
        )}
      </Stack>
      {!session && start && (
        <StartFields
          own={own}
          onChange={setOwn}
          box={box}
          above={{ name: "the box", values: { mode: start.mode, model: start.model ?? undefined } }}
        />
      )}
    </FormDialog>
  );
}

const days = [
  ["1", "Mon"],
  ["2", "Tue"],
  ["3", "Wed"],
  ["4", "Thu"],
  ["5", "Fri"],
  ["6", "Sat"],
  ["0", "Sun"],
] as const;

function TimingFields({ timing, onChange }: { timing: Timing; onChange: (timing: Timing) => void }) {
  const time = "time" in timing ? timing.time : "09:00";
  const starts: Record<Timing["every"], Timing> = {
    once: { every: "once", date: dayjs().add(1, "day").format("YYYY-MM-DD"), time },
    week: { every: "week", days: days.map(([day]) => day), time },
    custom: { every: "custom", cron: toTiming(timing).includes("T") ? "0 9 * * *" : toTiming(timing) },
  };
  return (
    <>
      <Choose
        label="When"
        value={timing.every}
        onChange={(every) => onChange(starts[every])}
        choices={{ once: "Once", week: "Days", custom: "Cron" }}
      />
      {timing.every === "week" && (
        <Chip.Group
          multiple
          value={timing.days}
          onChange={(days) => days.length > 0 && onChange({ ...timing, days })}
        >
          <Group gap={6}>
            {days.map(([day, name]) => (
              <Chip key={day} value={day} size="xs">
                {name}
              </Chip>
            ))}
          </Group>
        </Chip.Group>
      )}
      <Group grow align="flex-start">
        {timing.every === "once" && (
          <DateInput
            label="Date"
            value={timing.date}
            minDate={dayjs().format("YYYY-MM-DD")}
            onChange={(date) => date && onChange({ ...timing, date })}
          />
        )}
        {"time" in timing && (
          <TimePicker
            label="Time"
            value={timing.time}
            onChange={(time) => time && onChange({ ...timing, time })}
            withDropdown
          />
        )}
        {timing.every === "custom" && (
          <TextInput
            label="Cron"
            description="Minute, hour, day, month and weekday. 0 * * * * is every hour."
            value={timing.cron}
            onChange={(event) => onChange({ ...timing, cron: event.currentTarget.value })}
          />
        )}
      </Group>
    </>
  );
}

/** What the choices come to, so that a mistake shows before it is saved. */
function NextTime({ timing, timeZone }: { timing: Timing; timeZone: string }) {
  let text: string;
  try {
    const next = nextTime(toTiming(timing), timeZone);
    const note =
      zoneNamed(timeZone) === zoneNamed(browserZone)
        ? ""
        : `. The time above is for ${timeZone}, this one for ${browserZone}.`;
    text = next ? `Next: ${fullTime(next)}${note}` : "That time has passed, or never comes.";
  } catch (error) {
    text = (error as Error).message;
  }
  return (
    <Text size="sm" c="dimmed" role="status">
      {text}
    </Text>
  );
}
