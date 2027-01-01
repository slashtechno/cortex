import { Button, Menu } from "@mantine/core";
import { CalendarClock, Pause, PencilLine, Play, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { describeTiming } from "../../../server/schedules/timing.ts";
import { confirm } from "../components/dialogs.tsx";
import { Empty, Loaded, More, Page, Row, Rows } from "../components/ui.tsx";
import { api, type Schedule, send, useAction, useSchedules, useSessions } from "../lib/api.ts";
import { fullTime } from "../lib/time.ts";
import { ScheduleDialog } from "../schedule/schedule-dialog.tsx";

export function SchedulesPage() {
  const schedules = useSchedules();
  const [editing, setEditing] = useState<Schedule | "new">();
  return (
    <Page
      title="Schedules"
      actions={
        <Button leftSection={<Plus size={16} />} onClick={() => setEditing("new")}>
          New schedule
        </Button>
      }
    >
      <Loaded query={schedules}>
        {(list) =>
          list.length === 0 ? (
            <Empty>
              A schedule sends a message for you, once or regularly. You can also ask an agent to set one.
            </Empty>
          ) : (
            <Rows>
              {list.map((schedule) => (
                <ScheduleRow key={schedule.id} schedule={schedule} onEdit={() => setEditing(schedule)} />
              ))}
            </Rows>
          )
        }
      </Loaded>
      {editing && (
        <ScheduleDialog
          schedule={editing === "new" ? undefined : editing}
          onClose={() => setEditing(undefined)}
        />
      )}
    </Page>
  );
}

function ScheduleRow({ schedule, onEdit }: { schedule: Schedule; onEdit: () => void }) {
  const navigate = useNavigate();
  const sessions = useSessions().data ?? [];
  const session = sessions.find(({ id }) => id === schedule.session_id);
  const param = { id: schedule.id };
  const pause = useAction((paused: boolean) =>
    send(api.schedules[":id"].pause.$post({ param, json: { paused } })),
  );
  const run = useAction(() => send(api.schedules[":id"].run.$post({ param })), {
    onSuccess: ({ session }) => navigate(`/session/${session}`),
  });
  const remove = useAction(() => send(api.schedules[":id"].$delete({ param })));
  // As in server/schedules/run.ts: it does not start again while its last session is unfinished.
  const last = sessions.find(({ id }) => id === schedule.last_id);
  const due = schedule.next_at && schedule.next_at < Date.now();
  const next =
    due && last?.waiting
      ? "waits for your answer in its last session"
      : due && last?.working
        ? "waits for its last session to finish"
        : schedule.next_at && `next ${fullTime(schedule.next_at)}`;
  const about = [
    describeTiming(schedule.timing),
    schedule.paused ? "paused" : next,
    session ? `in “${session.title}”` : "a new session each time",
  ];
  return (
    <Row
      icon={<CalendarClock size={17} strokeWidth={1.75} />}
      title={schedule.text.split("\n")[0]}
      about={about.filter(Boolean).join(", ")}
      onClick={onEdit}
      right={
        <More label="Schedule options" loading={run.isPending}>
          <Menu.Item leftSection={<Play size={16} />} onClick={() => run.mutate()}>
            Run now
          </Menu.Item>
          <Menu.Item leftSection={<PencilLine size={16} />} onClick={onEdit}>
            Edit
          </Menu.Item>
          <Menu.Item leftSection={<Pause size={16} />} onClick={() => pause.mutate(!schedule.paused)}>
            {schedule.paused ? "Resume" : "Pause"}
          </Menu.Item>
          {schedule.last_id && (
            <Menu.Item
              leftSection={<CalendarClock size={16} />}
              onClick={() => navigate(`/session/${schedule.last_id}`)}
            >
              Open the last session
            </Menu.Item>
          )}
          <Menu.Divider />
          <Menu.Item
            color="red"
            leftSection={<Trash2 size={16} />}
            onClick={() =>
              confirm("Delete this schedule?", "Sessions it started stay.", "Delete schedule", () =>
                remove.mutate(),
              )
            }
          >
            Delete
          </Menu.Item>
        </More>
      }
    />
  );
}
