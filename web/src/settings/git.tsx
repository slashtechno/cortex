import {
  Button,
  CopyButton,
  Group,
  Input,
  PasswordInput,
  SegmentedControl,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { FormDialog } from "../components/dialogs.tsx";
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
  const [replacing, setReplacing] = useState<"push" | "sign">();
  const reload = () => queries.invalidateQueries({ queryKey: ["git"] });
  const save = useAction(() => send(api.git.$put({ json: { on, sign, name, email } })), {
    onSuccess: reload,
    shown: true,
  });
  const changed = on !== saved.on || sign !== saved.sign || name !== saved.name || email !== saved.email;
  return (
    <Stack>
      <Switch
        label="Lend my key to my boxes"
        description="Any program in a box can use it while Cortex is connected. The key itself stays here."
        checked={on}
        onChange={(event) => setOn(event.currentTarget.checked)}
      />
      <KeyField
        label="Push key"
        about="The public part. Add it to your account on GitHub, GitLab, Gitea or any other Git server."
        value={saved.key}
      >
        <Button onClick={() => setReplacing("push")}>Replace</Button>
        <DownloadKey use="push" />
      </KeyField>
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
            { value: "push", label: "With the push key" },
            { value: "own", label: "With another key" },
          ]}
        />
      </Input.Wrapper>
      {on && sign === "own" && (
        <KeyField
          label="Signing key"
          about="An SSH or GPG key. Add its public part to your Git server as a signing key."
          value={saved.signingKey}
        >
          <Button onClick={() => setReplacing("sign")}>{saved.signingKey ? "Replace" : "Add a key"}</Button>
          {saved.signingKey && <DownloadKey use="sign" />}
        </KeyField>
      )}
      <Problem error={save.error} />
      <Group>
        <Button variant="filled" onClick={() => save.mutate()} loading={save.isPending} disabled={!changed}>
          Save
        </Button>
      </Group>
      {replacing && (
        <NewKey
          use={replacing}
          replaces={replacing === "push" || Boolean(saved.signingKey)}
          onClose={() => setReplacing(undefined)}
          onSaved={reload}
        />
      )}
    </Stack>
  );
}

/** A key as its public part, which can be copied, with what can be done about it. */
function KeyField(props: { label: string; about: string; value: string | null; children: ReactNode }) {
  return (
    <Input.Wrapper label={props.label} description={props.about}>
      <Stack gap="xs" mt="xs">
        {props.value && (
          <Group gap="xs" wrap="nowrap">
            <TextInput
              flex={1}
              aria-label={props.label}
              value={props.value}
              readOnly
              styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
            />
            <CopyButton value={props.value}>
              {({ copied, copy }) => <Button onClick={copy}>{copied ? "Copied" : "Copy"}</Button>}
            </CopyButton>
          </Group>
        )}
        <Group gap="xs">{props.children}</Group>
      </Stack>
    </Input.Wrapper>
  );
}

const DownloadKey = ({ use }: { use: "push" | "sign" }) => (
  <Button component="a" href={`/api/git/keys/${use}`} download>
    Download
  </Button>
);

/** Cortex can create a push key. A signing key is one the user has already. */
function NewKey(props: {
  use: "push" | "sign";
  replaces: boolean;
  onClose: () => void;
  onSaved: () => unknown;
}) {
  const { use, replaces } = props;
  const [own, setOwn] = useState(use === "sign");
  const [secret, setSecret] = useState("");
  const [passphrase, setPassphrase] = useState("");
  return (
    <FormDialog
      title={`${replaces ? "Replace the" : "Add a"} ${use === "push" ? "push" : "signing"} key`}
      button={replaces ? "Replace" : "Add"}
      disabled={own && !secret.trim()}
      onClose={props.onClose}
      onSubmit={async () => {
        if (own) await send(api.git.keys[":use"].$put({ param: { use }, json: { secret, passphrase } }));
        else await send(api.git.keys.push.new.$post());
        await props.onSaved();
      }}
    >
      {replaces && (
        <>
          <Text size="sm">
            The present key is deleted from Cortex. Download it first if you want to keep it.
            {use === "push" && " Pushing fails until the new one is on your Git servers."}
          </Text>
          <div>
            <DownloadKey use={use} />
          </div>
        </>
      )}
      {use === "push" && (
        <SegmentedControl
          fullWidth
          value={own ? "own" : "new"}
          onChange={(value) => setOwn(value === "own")}
          data={[
            { value: "new", label: "Create a new key" },
            { value: "own", label: "Use my own" },
          ]}
        />
      )}
      {own && (
        <>
          <Textarea
            label="Private key"
            description={
              use === "push"
                ? "Such as the file ~/.ssh/id_ed25519."
                : "An SSH key file, or: gpg --armor --export-secret-subkeys <id>"
            }
            placeholder="-----BEGIN"
            autosize
            minRows={4}
            maxRows={8}
            value={secret}
            onChange={(event) => setSecret(event.currentTarget.value)}
          />
          <PasswordInput
            label="Passphrase, if it has one"
            autoComplete="off"
            value={passphrase}
            onChange={(event) => setPassphrase(event.currentTarget.value)}
          />
        </>
      )}
    </FormDialog>
  );
}

const signing = {
  no: "You can sign them later yourself.",
  push: "Add the push key to your Git server as a signing key too.",
  own: "Works while you are away, like the push key.",
};
