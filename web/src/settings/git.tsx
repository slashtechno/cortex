import {
  Button,
  CopyButton,
  Group,
  Input,
  PasswordInput,
  SegmentedControl,
  Stack,
  Switch,
  Textarea,
  TextInput,
} from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Loaded, Problem, Section } from "../components/ui.tsx";
import { api, send, useAction } from "../lib/api.ts";

const load = () => send(api.git.$get());

export function GitSettings() {
  const git = useQuery({ queryKey: ["git"], queryFn: load });
  return (
    <Section title="Git" about="Lets agents and terminals in your boxes push as you.">
      <Loaded query={git}>{(saved) => <GitForm saved={saved} />}</Loaded>
    </Section>
  );
}

type Saved = Awaited<ReturnType<typeof load>>;

function GitForm({ saved }: { saved: Saved }) {
  const queries = useQueryClient();
  const [on, setOn] = useState(saved.on);
  const [sign, setSign] = useState(saved.sign);
  const [name, setName] = useState(saved.name);
  const [email, setEmail] = useState(saved.email);
  const [gpgKey, setGpgKey] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const save = useAction(
    () => send(api.git.$put({ json: { on, sign, name, email, passphrase, ...(gpgKey && { gpgKey }) } })),
    {
      onSuccess: () => {
        setGpgKey("");
        setPassphrase("");
        return queries.invalidateQueries({ queryKey: ["git"] });
      },
      shown: true,
    },
  );
  const changed =
    on !== saved.on || sign !== saved.sign || name !== saved.name || email !== saved.email || gpgKey !== "";
  return (
    <Stack>
      <Switch
        label="Lend my key to my boxes"
        description="Any program in a box can use it while Cortex is connected. The key itself stays here."
        checked={on}
        onChange={(event) => setOn(event.currentTarget.checked)}
      />
      <Group align="flex-end" gap="xs">
        <TextInput
          flex={1}
          label="Public key"
          description="Add it to your account on GitHub, GitLab, Gitea or any other Git server."
          value={saved.key}
          readOnly
          styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
        />
        <CopyButton value={saved.key}>
          {({ copied, copy }) => <Button onClick={copy}>{copied ? "Copied" : "Copy"}</Button>}
        </CopyButton>
      </Group>
      <TextInput label="Name" value={name} onChange={(event) => setName(event.currentTarget.value)} />
      <TextInput label="Email" value={email} onChange={(event) => setEmail(event.currentTarget.value)} />
      <Input.Wrapper label="Sign commits" description={signing[sign]}>
        <SegmentedControl
          mt="xs"
          fullWidth
          value={sign}
          onChange={(value) => setSign(value as Saved["sign"])}
          disabled={!on}
          data={[
            { value: "no", label: "No" },
            { value: "ssh", label: "With this key" },
            { value: "gpg", label: "With GPG" },
          ]}
        />
      </Input.Wrapper>
      {sign === "gpg" && (
        <>
          <Textarea
            label={saved.gpg ? "Another GPG key" : "GPG private key"}
            description={
              saved.gpg
                ? `Signs with ${saved.gpg.id}, ${saved.gpg.owner}.`
                : "From: gpg --export-secret-keys --armor <id>. A signing subkey is enough."
            }
            placeholder="-----BEGIN PGP PRIVATE KEY BLOCK-----"
            autosize
            minRows={2}
            maxRows={6}
            value={gpgKey}
            onChange={(event) => setGpgKey(event.currentTarget.value)}
          />
          {gpgKey && (
            <PasswordInput
              label="Its passphrase"
              autoComplete="off"
              value={passphrase}
              onChange={(event) => setPassphrase(event.currentTarget.value)}
            />
          )}
        </>
      )}
      <Problem error={save.error} />
      <Group>
        <Button variant="filled" onClick={() => save.mutate()} loading={save.isPending} disabled={!changed}>
          Save
        </Button>
      </Group>
    </Stack>
  );
}

const signing = {
  no: "You can sign them later yourself.",
  ssh: "Also add the public key above as a signing key on your Git server.",
  gpg: "Cortex keeps the key and signs for your boxes, also when you are away.",
};
