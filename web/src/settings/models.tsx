import { Button, Menu, PasswordInput, Text, TextInput } from "@mantine/core";
import { EllipsisVertical, PencilLine, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { kinds, services } from "../../../server/accounts/kinds.ts";
import { AskText, confirm, FormDialog } from "../components/dialogs.tsx";
import { Picker } from "../components/picker.tsx";
import { Empty, IconButton, Loaded, Row, Rows, Section } from "../components/ui.tsx";
import { type Account, api, send, useAccounts, useAction } from "../lib/api.ts";

export function ModelSettings() {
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
      {adding && <AddAccount onClose={() => setAdding(false)} />}
    </Section>
  );
}

function AccountRow({ account }: { account: Account }) {
  const [renaming, setRenaming] = useState(false);
  const param = { id: account.id };
  const remove = useAction(() => send(api.accounts[":id"].$delete({ param })));
  const plan = kinds[account.kind].signIn !== null;
  return (
    <>
      <Row
        title={account.name}
        about={
          plan ? "Sign in once in each box, when a session there first uses it." : new URL(account.url).host
        }
        right={
          <Menu position="bottom-end" shadow="md">
            <Menu.Target>
              <span>
                <IconButton icon={EllipsisVertical} label={`Options for ${account.name}`} />
              </span>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item leftSection={<PencilLine size={16} />} onClick={() => setRenaming(true)}>
                Rename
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
            </Menu.Dropdown>
          </Menu>
        }
      />
      {renaming && (
        <AskText
          title="Rename account"
          label="Name"
          button="Rename"
          initial={account.name}
          onClose={() => setRenaming(false)}
          onSubmit={(name) => send(api.accounts[":id"].$patch({ param, json: { name } }))}
        />
      )}
    </>
  );
}

function AddAccount({ onClose }: { onClose: () => void }) {
  const [service, setService] = useState<(typeof services)[number]>();
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const plan = service && kinds[service.kind].signIn !== null;
  const own = service?.group === "Your own server";
  return (
    <FormDialog
      title="Add an account"
      button="Add"
      onClose={onClose}
      disabled={!service || !name.trim() || (!plan && !url) || (!plan && !own && !key)}
      onSubmit={() =>
        send(api.accounts.$post({ json: { kind: service!.kind, name: name.trim(), url, key } }))
      }
    >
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
      {own && (
        <TextInput
          label="Address"
          description="As Cortex reaches it. It has to work like OpenAI's."
          placeholder="http://localhost:8080/v1"
          value={url}
          onChange={(event) => setUrl(event.currentTarget.value)}
        />
      )}
      {service && !plan && (
        <PasswordInput
          label={own ? "API key, if it needs one" : "API key"}
          description="Stays in Cortex. Boxes never get it."
          autoComplete="off"
          value={key}
          onChange={(event) => setKey(event.currentTarget.value)}
        />
      )}
      {service && (
        <TextInput
          label="Name"
          description="Tells several of one kind apart."
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
        />
      )}
      {plan && (
        <Text size="sm" c="dimmed">
          You sign in once in each box, the first time a session there uses it. Programs in that box can read
          the sign-in.
        </Text>
      )}
    </FormDialog>
  );
}
