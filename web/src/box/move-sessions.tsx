import { Text } from "@mantine/core";
import { Box as BoxIcon } from "lucide-react";
import { useState } from "react";
import { FormDialog } from "../components/dialogs.tsx";
import { Picker } from "../components/picker.tsx";
import { api, send, useBoxes } from "../lib/api.ts";

/** Moves one session to another box, or all of a box, such as to its copy under a new name. */
export function MoveSessions(props: { box: string; session?: string; onClose: () => void }) {
  const { box, session, onClose } = props;
  const others = (useBoxes().data ?? []).filter(({ name }) => name !== box);
  const [to, setTo] = useState<string | null>(null);
  return (
    <FormDialog
      title={session ? "Move to another box" : `Move sessions of ${box}`}
      button="Move"
      onClose={onClose}
      disabled={!to}
      onSubmit={() => {
        const json = { to: to! };
        return session
          ? send(api.sessions[":id"].move.$post({ param: { id: session }, json }))
          : send(api.boxes[":box"]["move-sessions"].$post({ param: { box }, json }));
      }}
    >
      <div>
        <Picker
          label="Choose a box"
          icon={BoxIcon}
          choices={others.map(({ name }) => ({ value: name, label: name }))}
          value={to}
          onChange={setTo}
          empty="There is no other box."
        />
      </div>
      <Text size="sm" c="dimmed">
        {session
          ? "The chat and its schedules move, but files do not. The settings of the other box then decide what the agent can use. If the agent is working, it stops."
          : "All sessions and schedules move, archived ones too. Files and settings do not, so check the settings of the other box first. Agents that are working stop."}
      </Text>
    </FormDialog>
  );
}
