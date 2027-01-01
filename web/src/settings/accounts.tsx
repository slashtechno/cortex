import { Button, Menu, PasswordInput, Text, TextInput } from "@mantine/core";
import { PencilLine, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { kinds, services } from "../../../server/accounts/kinds.ts";
import { confirm, FormDialog } from "../components/dialogs.tsx";
import { Picker } from "../components/picker.tsx";
import { Empty, Loaded, More, Row, Rows, Section } from "../components/ui.tsx";
import { type Account, api, send, useAccounts, useAction } from "../lib/api.ts";

const ownServer = "Your own server";

export function AccountSettings() {
  const accounts = useAccounts();
  const [adding, setAdding] = useState(false);
  return (
    <Section
      title="Accounts"
      about="Where models come from. Add as many as you like, also several of one kind."
      action={
        <Button leftSection={<Plus size={16} />} onClick={() => setAdding(true)}>
          Add
        </Button>
      }
    >
      <Loaded query={accounts}>
        {(list) =>
          list.length === 0 ? (
            <Empty>No accounts yet.</Empty>
          ) : (
            <Rows>
              {list.map((account) => (
                <AccountRow key={account.id} account={account} />
              ))}
            </Rows>
          )
        }
      </Loaded>
      {adding && <AccountForm onClose={() => setAdding(false)} />}
    </Section>
  );
}

function AccountRow({ account }: { account: Account }) {
  const [editing, setEditing] = useState(false);
  const param = { id: account.id };
  const remove = useAction(() => send(api.accounts[":id"].$delete({ param })));
  const plan = kinds[account.kind].signIn !== null;
  return (
    <>
      <Row
        title={account.name}
        about={
          account.kind === "opencode"
            ? "In Auto it asks nothing in the box. Some free models learn from what you send."
            : plan
              ? "Sign in once in each box, when a session there first uses it."
              : new URL(account.url).host
        }
        right={
          <More label={`Options for ${account.name}`}>
            <Menu.Item leftSection={<PencilLine size={16} />} onClick={() => setEditing(true)}>
              Edit
            </Menu.Item>
            <Menu.Item
              color="red"
              leftSection={<Trash2 size={16} />}
              onClick={() =>
                confirm(
                  `Remove ${account.name}?`,
                  plan
                    ? "Sessions that use it need another model. To end its sign-ins too, sign out on the provider's site."
                    : "Its key is deleted. Sessions that use it need another model.",
                  "Remove",
                  () => remove.mutate(),
                )
              }
            >
              Remove
            </Menu.Item>
          </More>
        }
      />
      {editing && <AccountForm account={account} onClose={() => setEditing(false)} />}
    </>
  );
}

/** Adds an account, or changes one. */
function AccountForm({ account, onClose }: { account?: Account; onClose: () => void }) {
  const [service, setService] = useState<(typeof services)[number]>();
  const [name, setName] = useState(account?.name ?? "");
  const [url, setUrl] = useState(account?.url ?? "");
  const [key, setKey] = useState("");
  const kind = account?.kind ?? service?.kind;
  const plan = kind && kinds[kind].signIn !== null;
  // The address of a service in the list is known, so only that of one's own server is asked for.
  const own = account
    ? !plan && !services.some((service) => service.url === account.url && service.group !== ownServer)
    : service?.group === ownServer;
  return (
    <FormDialog
      title={account ? `Edit ${account.name}` : "Add an account"}
      button={account ? "Save" : "Add"}
      onClose={onClose}
      disabled={!kind || !name.trim() || (!plan && !url) || !(plan || own || key || account?.hasKey)}
      onSubmit={() => {
        const json = { name: name.trim(), url, key };
        return account
          ? send(api.accounts[":id"].$put({ param: { id: account.id }, json }))
          : send(api.accounts.$post({ json: { ...json, kind: kind! } }));
      }}
    >
      {!account && (
        <div>
          <Picker
            label="Choose a service"
            choices={services.map(({ name, group }) => ({ value: name, label: name, group }))}
            value={service?.name ?? null}
            onChange={(name) => {
              const chosen = services.find((service) => service.name === name)!;
              setService(chosen);
              setUrl(chosen.url);
              setName(chosen.url || kinds[chosen.kind].signIn ? chosen.name : "");
            }}
          />
        </div>
      )}
      {own && (
        <TextInput
          label="Address"
          description="It has to work like OpenAI's. From Docker, this computer is host.docker.internal."
          placeholder="http://localhost:8080/v1"
          value={url}
          onChange={(event) => setUrl(event.currentTarget.value)}
        />
      )}
      {kind && !plan && (
        <PasswordInput
          label={own ? "API key, if it needs one" : "API key"}
          description={
            account?.hasKey ? "Empty keeps the present one." : "Stays in Cortex. Boxes never get it."
          }
          autoComplete="off"
          value={key}
          onChange={(event) => setKey(event.currentTarget.value)}
        />
      )}
      {kind && (
        <TextInput
          label="Name"
          description="Tells several of one kind apart."
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
        />
      )}
      {plan && !account && (
        <Text size="sm" c="dimmed">
          You sign in once in each box, the first time a session there uses it. Programs in that box can read
          the sign-in.
        </Text>
      )}
    </FormDialog>
  );
}
