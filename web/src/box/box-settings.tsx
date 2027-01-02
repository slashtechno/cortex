import { Box, Input, NumberInput, Stack } from "@mantine/core";
import { useState } from "react";
import { kinds } from "../../../server/accounts/kinds.ts";
import type { Defaults } from "../../../server/sessions/defaults.ts";
import { ChooseRow } from "../components/choose.tsx";
import { FormDialog } from "../components/dialogs.tsx";
import { StartFields } from "../components/start-fields.tsx";
import { Loaded } from "../components/ui.tsx";
import { api, type Choices, send, useAccounts, useChoices, useConnections, useDefaults } from "../lib/api.ts";

/** What new sessions in a box start with, and what Cortex lets in and out of it. */
export function BoxSettings({ box, onClose }: { box: string; onClose: () => void }) {
  const saved = useChoices(box);
  const defaults = useDefaults();
  const connections = useConnections();
  const [changed, setChanged] = useState<Partial<Choices>>({});
  return (
    <FormDialog
      title={`Settings of ${box}`}
      button="Save"
      onClose={onClose}
      disabled={!saved.data}
      onSubmit={() =>
        send(api.boxes[":box"].choices.$put({ param: { box }, json: { ...saved.data!, ...changed } }))
      }
    >
      <Loaded query={saved}>
        {(saved) => (
          <Fields
            box={box}
            settings={defaults.data ?? {}}
            choices={{ ...saved, ...changed }}
            connections={connections}
            onChange={(change) => setChanged((before) => ({ ...before, ...change }))}
          />
        )}
      </Loaded>
    </FormDialog>
  );
}

const contact = {
  off: "Agents here and in other boxes cannot see each other's sessions.",
  ask: "Agents read each other's chats, and ask you before they send a message.",
  allow: "Agents read each other's chats, and send each other messages.",
};

const onOff = { off: "Off", on: "On" };

function Fields(props: {
  box: string;
  settings: Defaults;
  choices: Choices;
  connections: ReturnType<typeof useConnections>;
  onChange: (change: Partial<Choices>) => void;
}) {
  const { choices, connections, onChange } = props;
  const { git, memories, others, without, quiet, start } = choices;
  const keys = (useAccounts().data ?? []).filter(({ kind }) => !kinds[kind].inBox);
  const switchFor = ({ id, name }: { id: string; name: string }) => (
    <ChooseRow
      key={id}
      label={name}
      choices={onOff}
      usual="on"
      value={without.includes(id) ? "off" : "on"}
      onChange={(value) =>
        onChange({ without: value === "on" ? without.filter((other) => other !== id) : [...without, id] })
      }
    />
  );
  return (
    <>
      <Input.Wrapper label="New sessions start with">
        <Box mt="xs">
          <StartFields
            own={start}
            onChange={(start) => onChange({ start })}
            box={props.box}
            above={{ name: "Settings", values: props.settings }}
          />
        </Box>
      </Input.Wrapper>
      <Input.Wrapper label="What its agents can use">
        <Stack gap="xs" mt="xs">
          <ChooseRow
            label="Sessions in other boxes"
            about={`${contact[others]} Both boxes have to allow it.`}
            choices={{ off: "Off", ask: "Ask", allow: "Allow" }}
            usual="off"
            value={others}
            onChange={(others) => onChange({ others })}
          />
          <ChooseRow
            label="Git keys"
            choices={onOff}
            usual="on"
            value={git ? "on" : "off"}
            onChange={(value) => onChange({ git: value === "on" })}
          />
          <ChooseRow
            label="Memory and skills"
            choices={onOff}
            usual="on"
            value={memories ? "on" : "off"}
            onChange={(value) => onChange({ memories: value === "on" })}
          />
          <Loaded query={connections}>{(list) => list.map(switchFor)}</Loaded>
          {keys.map(switchFor)}
        </Stack>
      </Input.Wrapper>
      <NumberInput
        label="Close a quiet agent after"
        description="Some agents cannot say whether something still runs after their reply, such as a long test. They stay open this long."
        suffix=" minutes"
        min={1}
        value={quiet}
        onChange={(value) => onChange({ quiet: Number(value) || 1 })}
      />
    </>
  );
}
