import { Text, TextInput } from "@mantine/core";
import { useState } from "react";
import { FormDialog } from "../components/dialogs.tsx";
import { api, send } from "../lib/api.ts";

export function NewBox(props: { name: string; onClose: () => void; onMade: (name: string) => void }) {
  const [name, setName] = useState(props.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"));
  return (
    <FormDialog
      title="New box"
      button="Make box"
      disabled={!name}
      onClose={props.onClose}
      onSubmit={async () => {
        await send(api.boxes.$post({ json: { name } }));
        props.onMade(name);
      }}
    >
      <TextInput
        label="Name"
        description="Lowercase letters, digits and dashes."
        value={name}
        onChange={(event) => setName(event.currentTarget.value)}
        data-autofocus
      />
      <Text size="sm" c="dimmed">
        A box is a small Linux computer with its own files. The first one can take a few minutes.
      </Text>
    </FormDialog>
  );
}
