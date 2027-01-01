import { Button, Menu } from "@mantine/core";
import { ArrowRightLeft, Eraser, Play, Plus, RotateCw, Settings, Square, Trash2 } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { BoxSettings } from "../box/box-settings.tsx";
import { MoveSessions } from "../box/move-sessions.tsx";
import { NewBox } from "../box/new-box.tsx";
import { confirm } from "../components/dialogs.tsx";
import { Dot, Empty, Loaded, More, Page, Row, Rows, TextLink } from "../components/ui.tsx";
import {
  api,
  type Box,
  send,
  useAction,
  useBoxes,
  useGoneBoxes,
  usePouch,
  useSchedules,
  useSessions,
} from "../lib/api.ts";

export function BoxesPage() {
  const boxes = useBoxes();
  const pouch = usePouch();
  const gone = useGoneBoxes().data ?? [];
  const sessions = useSessions().data ?? [];
  const navigate = useNavigate();
  const [making, setMaking] = useState(false);

  if (pouch.data?.url === null)
    return (
      <Page title="Boxes">
        <Empty action={<TextLink to="/settings/pouch">Connect to pouch</TextLink>}>
          Boxes are made by a pouch server. Connect to one first.
        </Empty>
      </Page>
    );
  return (
    <Page
      title="Boxes"
      actions={
        <Button leftSection={<Plus size={16} />} onClick={() => setMaking(true)}>
          New box
        </Button>
      }
    >
      <Loaded query={boxes}>
        {(list) =>
          list.length + gone.length === 0 ? (
            <Empty>A box is a small Linux computer with its own files, where agents work.</Empty>
          ) : (
            <Rows>
              {list.map((box) => {
                const active = sessions.filter((session) => session.box === box.name && !session.archived);
                return (
                  <Row
                    key={box.name}
                    icon={<Dot kind={box.status === "running" ? "on" : "off"} label={box.status} />}
                    title={box.name}
                    about={`${box.status}, ${count(active.length, "session")}`}
                    to={`/boxes/${box.name}`}
                    right={<BoxMenu box={box} />}
                  />
                );
              })}
              {gone.map((name) => (
                <Row
                  key={name}
                  icon={<Dot kind="off" label="gone" />}
                  title={name}
                  about="No longer on your pouch server. Its chats are still here."
                  right={<GoneBoxMenu name={name} />}
                />
              ))}
            </Rows>
          )
        }
      </Loaded>
      {making && (
        <NewBox name="" onClose={() => setMaking(false)} onMade={(name) => navigate(`/boxes/${name}`)} />
      )}
    </Page>
  );
}

function GoneBoxMenu({ name }: { name: string }) {
  const [moving, setMoving] = useState(false);
  return (
    <>
      <More label={`Options for ${name}`}>
        <MoveItem onClick={() => setMoving(true)} />
        <DeleteBox gone name={name} />
      </More>
      {moving && <MoveSessions box={name} onClose={() => setMoving(false)} />}
    </>
  );
}

const MoveItem = ({ onClick }: { onClick: () => void }) => (
  <Menu.Item leftSection={<ArrowRightLeft size={16} />} onClick={onClick}>
    Move sessions to another box
  </Menu.Item>
);

export function BoxMenu({ box, onDeleted }: { box: Box; onDeleted?: () => void }) {
  const [open, setOpen] = useState(false);
  const [moving, setMoving] = useState(false);
  const act = useAction((action: "start" | "stop" | "restart") =>
    send(api.boxes[":box"][":action{start|stop|restart}"].$post({ param: { box: box.name, action } })),
  );
  const working = (useSessions().data ?? []).filter((session) => session.box === box.name && session.working);
  const titles = working.map(({ title }) => title).join(", ");
  const unlessWorking = (action: "stop" | "restart", title: string, about: string) =>
    working.length === 0
      ? act.mutate(action)
      : confirm(`${title} ${box.name}?`, about, `${title} box`, () => act.mutate(action));
  const clean = useAction(() => send(api.boxes[":box"].clean.$post({ param: { box: box.name } })));
  return (
    <>
      <More label={`Options for ${box.name}`} loading={act.isPending || clean.isPending}>
        <Menu.Item leftSection={<Settings size={16} />} onClick={() => setOpen(true)}>
          Settings
        </Menu.Item>
        <MoveItem onClick={() => setMoving(true)} />
        {box.status === "running" ? (
          <>
            <Menu.Item
              leftSection={<RotateCw size={16} />}
              onClick={() =>
                unlessWorking(
                  "restart",
                  "Restart",
                  `These sessions are interrupted, and then carry on: ${titles}.`,
                )
              }
            >
              Restart
            </Menu.Item>
            <Menu.Item
              leftSection={<Square size={16} />}
              onClick={() =>
                unlessWorking("stop", "Stop", `The agents in these sessions stop too: ${titles}.`)
              }
            >
              Stop
            </Menu.Item>
            <Menu.Item
              leftSection={<Eraser size={16} />}
              onClick={() =>
                confirm(
                  `Remove Cortex from ${box.name}?`,
                  `Its sessions stop and go to the archive, and its schedules are paused. The agents that Cortex installed, their sign-ins and the copies for undoing changes are deleted from the box. Your own files stay, and so do agents you added.`,
                  "Remove",
                  () => clean.mutate(),
                )
              }
            >
              Remove Cortex from it
            </Menu.Item>
          </>
        ) : (
          <Menu.Item leftSection={<Play size={16} />} onClick={() => act.mutate("start")}>
            Start
          </Menu.Item>
        )}
        <Menu.Divider />
        <DeleteBox name={box.name} onDeleted={onDeleted} />
      </More>
      {open && <BoxSettings box={box.name} onClose={() => setOpen(false)} />}
      {moving && <MoveSessions box={box.name} onClose={() => setMoving(false)} />}
    </>
  );
}

function DeleteBox({ name, gone, onDeleted }: { name: string; gone?: boolean; onDeleted?: () => void }) {
  const remove = useAction(() => send(api.boxes[":box"].$delete({ param: { box: name } })), {
    onSuccess: onDeleted,
  });
  const sessions = (useSessions().data ?? []).filter(({ box }) => box === name);
  const schedules = (useSchedules().data ?? []).filter(
    ({ start, session_id }) => start?.box === name || sessions.some(({ id }) => id === session_id),
  );
  const counts = `${count(sessions.length, "session")} and ${count(schedules.length, "schedule")}`;
  return (
    <Menu.Item
      color="red"
      leftSection={<Trash2 size={16} />}
      disabled={remove.isPending}
      onClick={() =>
        confirm(
          `Delete ${name}?`,
          `${gone ? "What Cortex keeps of it is" : "Its files and settings are"} deleted for good, with ${counts}. That includes archived sessions.`,
          "Delete box",
          () => remove.mutate(),
        )
      }
    >
      Delete
    </Menu.Item>
  );
}

const count = (number: number, thing: string) => `${number} ${thing}${number === 1 ? "" : "s"}`;
