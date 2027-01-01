import { Button } from "@mantine/core";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { BoxMenu, GoneBoxMenu } from "../box/box-menu.tsx";
import { NewBox } from "../box/new-box.tsx";
import { Dot, Empty, Loaded, Page, Row, Rows, TextLink } from "../components/ui.tsx";
import { useBoxes, useGoneBoxes, usePouch, useSessions } from "../lib/api.ts";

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

const count = (number: number, thing: string) => `${number} ${thing}${number === 1 ? "" : "s"}`;
