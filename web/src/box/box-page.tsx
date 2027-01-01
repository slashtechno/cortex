import { Title } from "@mantine/core";
import { ArrowLeft, Plus } from "lucide-react";
import { useNavigate, useParams } from "react-router";
import { home } from "../../../server/boxes/shell.ts";
import { Dot, Empty, IconButton, PageBar, TextLink } from "../components/ui.tsx";
import { useBoxes } from "../lib/api.ts";
import { BoxMenu } from "../pages/boxes.tsx";
import { BoxAccounts } from "./accounts.tsx";
import { Apps } from "./apps.tsx";
import classes from "./box.module.css";
import { Files } from "./files.tsx";
import { Panes } from "./panes.tsx";
import { Terminals } from "./terminal.tsx";

export function BoxPage() {
  const { box: name = "" } = useParams();
  const navigate = useNavigate();
  const boxes = useBoxes().data;
  const box = boxes?.find((box) => box.name === name);
  return (
    <div className={classes.whole}>
      <PageBar
        before={<IconButton icon={ArrowLeft} label="Back to boxes" onClick={() => navigate("/boxes")} />}
        title={<Title order={1}>{name}</Title>}
        actions={
          box && (
            <>
              <IconButton icon={Plus} label="New session" onClick={() => navigate(`/?box=${name}`)} />
              <Dot kind={box.status === "running" ? "on" : "off"} label={box.status} />
              <BoxMenu box={box} onDeleted={() => navigate("/boxes")} />
            </>
          )
        }
      />
      {boxes && !box ? (
        <Empty action={<TextLink to="/boxes">Go to Boxes</TextLink>}>
          Your pouch server has no box with this name.
        </Empty>
      ) : (
        <Panes
          panes={{
            Files: () => <Files box={name} start={home} />,
            Terminal: () => <Terminals box={name} />,
            Apps: () => <Apps box={name} />,
            Accounts: () => <BoxAccounts box={name} />,
          }}
        />
      )}
    </div>
  );
}
