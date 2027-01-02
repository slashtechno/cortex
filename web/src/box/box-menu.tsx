// What can be done with a box, on the Boxes page and on its own.
import { Menu } from "@mantine/core";
import { ArrowRightLeft, Braces, Eraser, Play, RotateCw, Settings, Square, Trash2 } from "lucide-react";
import { useState } from "react";
import { confirm } from "../components/dialogs.tsx";
import { isBusy } from "../components/session-dot.tsx";
import { More } from "../components/ui.tsx";
import { api, type Box, send, useAction, useSessions } from "../lib/api.ts";
import { BoxSettings } from "./box-settings.tsx";
import { MoveSessions } from "./move-sessions.tsx";
import { Variables } from "./variables.tsx";

export function GoneBoxMenu({ name }: { name: string }) {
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
  const [editing, setEditing] = useState(false);
  const act = useAction((action: "start" | "stop" | "restart") =>
    send(api.boxes[":box"][":action{start|stop|restart}"].$post({ param: { box: box.name, action } })),
  );
  const working = (useSessions().data ?? []).filter((session) => session.box === box.name && isBusy(session));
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
            <Menu.Item leftSection={<Braces size={16} />} onClick={() => setEditing(true)}>
              Variables
            </Menu.Item>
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
      {editing && <Variables box={box.name} onClose={() => setEditing(false)} />}
      {moving && <MoveSessions box={box.name} onClose={() => setMoving(false)} />}
    </>
  );
}

function DeleteBox({ name, gone, onDeleted }: { name: string; gone?: boolean; onDeleted?: () => void }) {
  const remove = useAction(() => send(api.boxes[":box"].$delete({ param: { box: name } })), {
    onSuccess: onDeleted,
  });
  return (
    <Menu.Item
      color="red"
      leftSection={<Trash2 size={16} />}
      disabled={remove.isPending}
      onClick={() =>
        confirm(
          `Delete ${name}?`,
          `${gone ? "What Cortex keeps of it is" : "Its files and settings are"} deleted for good, with its schedules and all its sessions, also archived ones.`,
          "Delete box",
          () => remove.mutate(),
        )
      }
    >
      Delete
    </Menu.Item>
  );
}
