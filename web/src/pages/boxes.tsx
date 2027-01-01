import { Button, Menu } from "@mantine/core";
import { Eraser, Play, Plus, RotateCw, Settings, Square, Trash2 } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { BoxSettings } from "../box/box-settings.tsx";
import { NewBox } from "../box/new-box.tsx";
import { confirm } from "../components/dialogs.tsx";
import { Dot, Empty, Loaded, More, Page, Row, Rows, TextLink } from "../components/ui.tsx";
import { api, type Box, send, useAction, useBoxes, usePouch, useSchedules, useSessions } from "../lib/api.ts";

export function BoxesPage() {
  const boxes = useBoxes();
  const pouch = usePouch();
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
          list.length === 0 ? (
            <Empty>A box is a small Linux computer with its own files, where agents work.</Empty>
          ) : (
            <Rows>
              {list.map((box) => {
                const count = sessions.filter(
                  (session) => session.box === box.name && !session.archived,
                ).length;
                return (
                  <Row
                    key={box.name}
                    icon={<Dot kind={box.status === "running" ? "on" : "off"} label={box.status} />}
                    title={box.name}
                    about={`${box.status}, ${count === 1 ? "1 session" : `${count} sessions`}`}
                    to={`/boxes/${box.name}`}
                    right={<BoxMenu box={box} />}
                  />
                );
              })}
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

export function BoxMenu({ box, onDeleted }: { box: Box; onDeleted?: () => void }) {
  const [open, setOpen] = useState(false);
  const act = useAction((action: "start" | "stop" | "restart") =>
    send(api.boxes[":box"][":action{start|stop|restart}"].$post({ param: { box: box.name, action } })),
  );
  const remove = useAction(() => send(api.boxes[":box"].$delete({ param: { box: box.name } })), {
    onSuccess: onDeleted,
  });
  const working = (useSessions().data ?? []).filter((session) => session.box === box.name && session.working);
  const titles = working.map(({ title }) => title).join(", ");
  const unlessWorking = (action: "stop" | "restart", title: string, about: string) =>
    working.length === 0
      ? act.mutate(action)
      : confirm(`${title} ${box.name}?`, about, `${title} box`, () => act.mutate(action));
  const mine = new Set(
    (useSessions().data ?? []).filter((each) => each.box === box.name).map(({ id }) => id),
  );
  const scheduled = (useSchedules().data ?? []).some(
    ({ start, session_id }) => start?.box === box.name || mine.has(session_id ?? ""),
  );
  const schedules = scheduled ? " Its schedules stay: pause or delete them too." : "";
  const clean = useAction(() => send(api.boxes[":box"].clean.$post({ param: { box: box.name } })));
  return (
    <>
      <More label={`Options for ${box.name}`} loading={act.isPending || remove.isPending || clean.isPending}>
        <Menu.Item leftSection={<Settings size={16} />} onClick={() => setOpen(true)}>
          Settings
        </Menu.Item>
        {box.status === "running" ? (
          <>
            <Menu.Item
              leftSection={<RotateCw size={16} />}
              onClick={() =>
                unlessWorking("restart", "Restart", `This interrupts, and then carries on: ${titles}.`)
              }
            >
              Restart
            </Menu.Item>
            <Menu.Item
              leftSection={<Square size={16} />}
              onClick={() => unlessWorking("stop", "Stop", `The agent stops too, in: ${titles}.`)}
            >
              Stop
            </Menu.Item>
            <Menu.Item
              leftSection={<Eraser size={16} />}
              onClick={() =>
                confirm(
                  `Remove Cortex from ${box.name}?`,
                  `Its sessions stop and go to the archive. The agents that Cortex installed, their sign-ins and the copies for undoing changes are deleted from the box. Your own files stay, and so do agents you added.${schedules}`,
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
        <Menu.Item
          color="red"
          leftSection={<Trash2 size={16} />}
          onClick={() =>
            confirm(
              `Delete ${box.name}?`,
              `All its files are deleted for good. Its chats and settings stay, and a new box with this name gets them.${schedules}`,
              "Delete box",
              () => remove.mutate(),
            )
          }
        >
          Delete
        </Menu.Item>
      </More>
      {open && <BoxSettings box={box.name} onClose={() => setOpen(false)} />}
    </>
  );
}
