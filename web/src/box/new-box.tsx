import { Text, TextInput } from "@mantine/core";
import { useInputState } from "@mantine/hooks";
import { FormDialog } from "../components/dialogs.tsx";
import { api, queries, send } from "../lib/api.ts";

export function NewBox(props: { name: string; onClose: () => void; onMade: (name: string) => void }) {
  const [name, setName] = useInputState(props.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"));
  return (
    <FormDialog
      title="New box"
      button="Create"
      disabled={!name}
      onClose={props.onClose}
      onSubmit={async () => {
        await send(api.boxes.$post({ json: { name } }));
        await queries.invalidateQueries({ queryKey: ["boxes"] }); // or its page does not find it
        props.onMade(name);
      }}
    >
      <TextInput
        label="Name"
        description="Lowercase letters, digits and dashes."
        value={name}
        onChange={setName}
        data-autofocus
      />
      <Text size="sm" c="dimmed">
        A box is a small Linux computer with its own files. The first one can take a few minutes.
      </Text>
    </FormDialog>
  );
}
