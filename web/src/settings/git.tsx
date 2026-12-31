import {
  Box,
  Button,
  Code,
  CopyButton,
  Group,
  Input,
  PasswordInput,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Choose } from "../components/choose.tsx";
import { confirm, FormDialog } from "../components/dialogs.tsx";
import { Loaded, Problem, Row, Rows, Section } from "../components/ui.tsx";
import { api, send, useAction, useBoxes } from "../lib/api.ts";

const load = () => send(api.git.$get());

export function GitSettings() {
  const git = useQuery({ queryKey: ["git"], queryFn: load });
  return (
    <Section
      title="Git"
      about="Agents and terminals in your boxes push and sign as you, with keys kept here."
    >
      <Loaded query={git}>{(saved) => <GitForm saved={saved} />}</Loaded>
    </Section>
  );
}

type Saved = Awaited<ReturnType<typeof load>>;
type Use = "push" | "sign";

function GitForm({ saved }: { saved: Saved }) {
  const queries = useQueryClient();
  const [sign, setSign] = useState(saved.sign);
  const [name, setName] = useState(saved.name);
  const [email, setEmail] = useState(saved.email);
  const [adding, setAdding] = useState<Use>();
  const reload = () => queries.invalidateQueries({ queryKey: ["git"] });
  const { without } = saved;
  const save = useAction(() => send(api.git.$put({ json: { sign, name, email, without } })), {
    onSuccess: reload,
    shown: true,
  });
  const remove = useAction((use: Use) => send(api.git.keys[":use"].$delete({ param: { use } })), {
    onSuccess: (_, use) => {
      if (sign === (use === "sign" ? "own" : "push")) setSign("no");
      return reload();
    },
  });
  const buttons = (use: Use, key: string | null) =>
    key ? (
      <>
        <Button onClick={() => setAdding(use)}>Replace</Button>
        <DownloadKey use={use} />
        <Button
          onClick={() =>
            confirm(
              `Remove the ${names[use]}?`,
              "Your boxes can no longer use it. Download it first if you want to keep it.",
              "Remove",
              () => remove.mutate(use),
            )
          }
        >
          Remove
        </Button>
      </>
    ) : (
      <Button onClick={() => setAdding(use)}>Add a key</Button>
    );
  const changed = sign !== saved.sign || name !== saved.name || email !== saved.email;
  return (
    <Stack>
      <KeyField
        label="Push key"
        about={
          saved.key
            ? "The public part. Add it to your account on GitHub, GitLab, Gitea or any other Git server."
            : "Without one, your boxes cannot push as you."
        }
        value={saved.key}
      >
        {buttons("push", saved.key)}
      </KeyField>
      <Input.Wrapper label="Sign commits" description={signing[sign]}>
        <Box mt="xs">
          <Choose
            label="Sign commits"
            value={sign}
            onChange={setSign}
            choices={{
              no: "No",
              ...(saved.key && { push: "With the push key" }),
              own: saved.key ? "With another key" : "With a key",
            }}
          />
        </Box>
      </Input.Wrapper>
      {(sign === "own" || saved.signingKey) && (
        <KeyField
          label="Signing key"
          about="An SSH or GPG key. Add its public part to your Git server as a signing key."
          value={saved.signingKey}
        >
          {buttons("sign", saved.signingKey)}
        </KeyField>
      )}
      <TextInput
        label="Name"
        description="On the commits. Empty uses what is set in the box."
        value={name}
        onChange={(event) => setName(event.currentTarget.value)}
      />
      <TextInput label="Email" value={email} onChange={(event) => setEmail(event.currentTarget.value)} />
      <Problem error={save.error ?? remove.error} />
      <Group>
        <Button variant="filled" onClick={() => save.mutate()} loading={save.isPending} disabled={!changed}>
          Save
        </Button>
      </Group>
      {(saved.key || saved.signingKey) && <BoxesWithKeys saved={saved} onSaved={reload} />}
      {adding && (
        <NewKey
          use={adding}
          replaces={Boolean(adding === "push" ? saved.key : saved.signingKey)}
          onClose={() => setAdding(undefined)}
          onSaved={() => {
            if (adding === "sign") setSign("own");
            return reload();
          }}
        />
      )}
    </Stack>
  );
}

function BoxesWithKeys({ saved, onSaved }: { saved: Saved; onSaved: () => unknown }) {
  const boxes = useBoxes();
  const { sign, name, email, without } = saved;
  const save = useAction(
    (without: string[]) => send(api.git.$put({ json: { sign, name, email, without } })),
    { onSuccess: onSaved },
  );
  if (!boxes.data?.length) return null;
  return (
    <Input.Wrapper label="Boxes that can use the keys" description="New boxes can.">
      <Box mt="xs">
        <Rows>
          {boxes.data.map((box) => (
            <Row
              key={box.name}
              title={box.name}
              right={
                <Switch
                  aria-label={box.name}
                  checked={!without.includes(box.name)}
                  disabled={save.isPending}
                  onChange={(event) =>
                    save.mutate(
                      event.currentTarget.checked
                        ? without.filter((other) => other !== box.name)
                        : [...without, box.name],
                    )
                  }
                />
              }
            />
          ))}
        </Rows>
      </Box>
    </Input.Wrapper>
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

const DownloadKey = ({ use }: { use: Use }) => (
  <Button component="a" href={`/api/git/keys/${use}`} download>
    Download
  </Button>
);

/** Cortex can create a push key. A signing key is one the user has already. */
function NewKey(props: { use: Use; replaces: boolean; onClose: () => void; onSaved: () => unknown }) {
  const { use, replaces } = props;
  const [own, setOwn] = useState(use === "sign");
  const [secret, setSecret] = useState("");
  const [passphrase, setPassphrase] = useState("");
  return (
    <FormDialog
      title={`${replaces ? "Replace the" : "Add a"} ${names[use]}`}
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
        <Choose
          label="Which key"
          value={own ? "own" : "new"}
          onChange={(value) => setOwn(value === "own")}
          choices={{ new: "Create a new key", own: "Use my own" }}
        />
      )}
      {own && (
        <>
          <Textarea
            label="Private key"
            description={
              use === "push"
                ? "Such as the file ~/.ssh/id_ed25519."
                : "An SSH key file, or a GPG key from one of the commands below."
            }
            placeholder="-----BEGIN"
            autosize
            minRows={4}
            maxRows={8}
            value={secret}
            onChange={(event) => setSecret(event.currentTarget.value)}
          />
          {use === "sign" && <GpgHelp />}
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

const GpgHelp = () => (
  <Stack gap={4}>
    <Text size="xs">A GPG signing subkey, which leaves your main key out of Cortex:</Text>
    <Code block style={{ whiteSpace: "pre-wrap" }}>
      gpg --armor --export-secret-subkeys '&lt;subkey id&gt;!'
    </Code>
    <Text size="xs">Without one, the whole key:</Text>
    <Code block style={{ whiteSpace: "pre-wrap" }}>
      gpg --armor --export-secret-keys &lt;key id&gt;
    </Code>
    <Text size="xs">
      <Code>gpg -K --keyid-format long</Code> lists the ids. A signing subkey is an ssb line with [S].
    </Text>
  </Stack>
);

const names = { push: "push key", sign: "signing key" };

const signing = {
  no: "You can sign them later yourself.",
  push: "Add the push key to your Git server as a signing key too.",
  own: "Works while you are away, like the push key.",
};
