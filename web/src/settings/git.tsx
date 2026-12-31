import { Anchor, Button, CopyButton, Group, Stack, Switch, Text, TextInput } from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Loaded, Problem, Section } from "../components/ui.tsx";
import { api, send, useAction } from "../lib/api.ts";

export function GitSettings() {
  const git = useQuery({ queryKey: ["git"], queryFn: () => send(api.git.$get()) });
  return (
    <Section title="Git" about="Lets agents and terminals in your boxes push as you.">
      <Loaded query={git}>{(saved) => <GitForm saved={saved} />}</Loaded>
    </Section>
  );
}

function GitForm({
  saved,
}: {
  saved: { on: boolean; sign: boolean; name: string; email: string; key: string };
}) {
  const queries = useQueryClient();
  const [on, setOn] = useState(saved.on);
  const [sign, setSign] = useState(saved.sign);
  const [name, setName] = useState(saved.name);
  const [email, setEmail] = useState(saved.email);
  const save = useAction(() => send(api.git.$put({ json: { on, sign, name, email } })), {
    onSuccess: () => queries.invalidateQueries({ queryKey: ["git"] }),
    shown: true,
  });
  const changed = on !== saved.on || sign !== saved.sign || name !== saved.name || email !== saved.email;
  return (
    <Stack>
      <Switch
        label="Lend my key to my boxes"
        description="Any program in a box can push with it while Cortex is connected. The key itself stays here."
        checked={on}
        onChange={(event) => setOn(event.currentTarget.checked)}
      />
      <Switch
        label="Sign commits with it too"
        description="Off, commits made through Cortex are unsigned, and you can sign them later yourself."
        checked={sign}
        disabled={!on}
        onChange={(event) => setSign(event.currentTarget.checked)}
      />
      <TextInput label="Name" value={name} onChange={(event) => setName(event.currentTarget.value)} />
      <TextInput label="Email" value={email} onChange={(event) => setEmail(event.currentTarget.value)} />
      <Group align="flex-end" gap="xs">
        <TextInput
          flex={1}
          label="Public key"
          value={saved.key}
          readOnly
          styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
        />
        <CopyButton value={saved.key}>
          {({ copied, copy }) => <Button onClick={copy}>{copied ? "Copied" : "Copy"}</Button>}
        </CopyButton>
      </Group>
      <Text size="sm" c="dimmed">
        On GitHub, add it in{" "}
        <Anchor href="https://github.com/settings/ssh/new" target="_blank" rel="noreferrer" inherit>
          SSH keys
        </Anchor>{" "}
        as an authentication key. To sign, add it once more as a signing key.
      </Text>
      <Problem error={save.error} />
      <Group>
        <Button variant="filled" onClick={() => save.mutate()} loading={save.isPending} disabled={!changed}>
          Save
        </Button>
      </Group>
    </Stack>
  );
}
