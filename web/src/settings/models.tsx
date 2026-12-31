import { Button, Menu, PasswordInput, SegmentedControl, Stack, Text, TextInput } from "@mantine/core";
import { EllipsisVertical, PencilLine, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { type Kind, kinds, services } from "../../../server/accounts/kinds.ts";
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
  const [kind, setKind] = useState<Kind>("claude");
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const service = services.find((service) => service.url === url);
  const suggested = kind === "openai" ? (service?.name ?? "") : kinds[kind].label;
  return (
    <FormDialog
      title="Add an account"
      button="Add"
      onClose={onClose}
      disabled={
        !(name.trim() || suggested) || (kind === "openai" && !url) || (kind === "anthropic" && !key && !url)
      }
      onSubmit={() => send(api.accounts.$post({ json: { kind, name: name.trim() || suggested, url, key } }))}
    >
      <SegmentedControl
        orientation="vertical"
        aria-label="Kind"
        value={kind}
        onChange={(value) => setKind(value as Kind)}
        data={Object.entries(kinds).map(([value, { label }]) => ({ value, label }))}
      />
      {kind === "openai" && (
        <>
          <div>
            <Picker
              label="Choose a service"
              choices={services.map(({ name, url }) => ({ value: url, label: name }))}
              value={service ? url : null}
              onChange={setUrl}
            />
          </div>
          <TextInput
            label="Address"
            description="Any service that works like OpenAI's."
            placeholder="https://api.example.com/v1"
            value={url}
            onChange={(event) => setUrl(event.currentTarget.value)}
          />
        </>
      )}
      {kinds[kind].signIn === null && (
        <PasswordInput
          label="API key"
          description="Stays in Cortex. Boxes never get it."
          autoComplete="off"
          value={key}
          onChange={(event) => setKey(event.currentTarget.value)}
        />
      )}
      <TextInput
        label="Name"
        placeholder={suggested || "My models"}
        value={name}
        onChange={(event) => setName(event.currentTarget.value)}
      />
      {kinds[kind].signIn !== null && (
        <Stack gap={4}>
          <Text size="sm" c="dimmed">
            You sign in inside each box, the first time a session there uses it. Programs in that box can read
            the sign-in.
          </Text>
        </Stack>
      )}
    </FormDialog>
  );
}
