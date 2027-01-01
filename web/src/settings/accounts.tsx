import { Box, Button, Input, Menu, PasswordInput, Text, TextInput } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { PencilLine, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { type AgentCommands, kinds, services } from "../../../server/accounts/kinds.ts";
import { confirm, FormDialog } from "../components/dialogs.tsx";
import { Picker } from "../components/picker.tsx";
import { Empty, Loaded, More, Row, Rows, Section } from "../components/ui.tsx";
import { type Account, api, modelsOf, send, useAccounts, useAction } from "../lib/api.ts";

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
  const { inBox } = kinds[account.kind];
  return (
    <>
      <Row
        title={account.name}
        about={kinds[account.kind].about ?? new URL(account.url).host}
        onClick={() => setEditing(true)}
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
                  `Sessions and schedules that use it need another model. ${
                    account.kind === "agent"
                      ? "The agent and its sign-in stay in your boxes."
                      : inBox
                        ? "Its sign-ins are deleted in the boxes that are running now. To end all of them, sign out on the provider's site."
                        : "Its key is deleted."
                  }`,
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

const agentFields = [
  {
    field: "command",
    label: "Start",
    description: "Starts it in the box, with the Agent Client Protocol (ACP).",
    placeholder: "agent acp",
  },
  {
    field: "install",
    label: "Install",
    description: "Runs once in each box, when you set it up there.",
    placeholder: "mise use -g agent",
  },
  {
    field: "sign_in",
    label: "Sign in",
    description: "Runs after the install. Leave it empty if the agent needs no sign-in.",
    placeholder: "agent login",
  },
] as const;

/** Another model than the session's own, such as a stronger one for a small model. */
function Reviewer(props: { account: Account; value: string; onChange: (model: string) => void }) {
  const { data, error } = useQuery(modelsOf(props.account.id, null));
  const choices = (data?.models ?? []).map((model) => ({ value: model, label: model }));
  // The one in use stays in the list when the account cannot be asked right now.
  if (props.value && !data?.models.includes(props.value))
    choices.unshift({ value: props.value, label: props.value });
  return (
    <Input.Wrapper
      label="Model that checks commands"
      description={'Used when "Ask before every change" is off.'}
      error={error?.message}
    >
      <Box my={6}>
        <Picker
          label="Model that checks commands"
          choices={[{ value: "", label: "The session's own" }, ...choices]}
          value={props.value}
          onChange={props.onChange}
        />
      </Box>
    </Input.Wrapper>
  );
}

/** Adds an account, or changes one. */
function AccountForm({ account, onClose }: { account?: Account; onClose: () => void }) {
  const [service, setService] = useState<(typeof services)[number]>();
  const [name, setName] = useState(account?.name ?? "");
  const [url, setUrl] = useState(account?.url ?? "");
  const [key, setKey] = useState("");
  const [commands, setCommands] = useState<AgentCommands>({
    install: account?.install ?? "",
    command: account?.command ?? "",
    sign_in: account?.sign_in ?? "",
  });
  const [reviewer, setReviewer] = useState(account?.reviewer ?? "");
  const computer =
    useQuery({ queryKey: ["computer"], queryFn: () => send(api.computer.$get()) }).data?.host ?? "localhost";
  const kind = account?.kind ?? service?.kind;
  const agent = kind === "agent";
  const inBox = kind && kinds[kind].inBox;
  // The address of a service in the list is known, so only that of one's own server is asked for.
  const own = account
    ? !inBox && !services.some((service) => service.url === account.url && service.group !== ownServer)
    : service?.group === ownServer;
  return (
    <FormDialog
      title={account ? `Edit ${account.name}` : "Add an account"}
      button={account ? "Save" : "Add"}
      onClose={onClose}
      disabled={
        !kind ||
        !name.trim() ||
        (!inBox && !url) ||
        !(inBox || own || key || account?.hasKey) ||
        (agent && !commands.command.trim())
      }
      onSubmit={() => {
        const json = { name: name.trim(), url, key, ...commands };
        return account
          ? send(api.accounts[":id"].$put({ param: { id: account.id }, json: { ...json, reviewer } }))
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
              setUrl(chosen.url.replace("localhost", computer));
              const { install = "", command = "", sign_in = "" } = chosen;
              setCommands({ install, command, sign_in });
              setName(chosen.name.startsWith("Another") ? "" : chosen.name);
            }}
          />
        </div>
      )}
      {own && (
        <TextInput
          label="Address"
          description={`The server has to work like OpenAI's. The computer that Cortex runs on is ${computer}.`}
          placeholder={`http://${computer}:8080/v1`}
          value={url}
          onChange={(event) => setUrl(event.currentTarget.value)}
        />
      )}
      {agent &&
        agentFields.map(({ field, ...about }) => (
          <TextInput
            key={field}
            {...about}
            value={commands[field]}
            onChange={(event) => setCommands({ ...commands, [field]: event.currentTarget.value })}
          />
        ))}
      {kind && !inBox && (
        <PasswordInput
          label={own ? "API key, if it needs one" : "API key"}
          description={
            account?.hasKey ? "Leave empty to keep the current one." : "Stays in Cortex. Boxes never get it."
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
      {account?.kind === "openai" && <Reviewer account={account} value={reviewer} onChange={setReviewer} />}
      {agent && !account && (
        <Text size="sm" c="dimmed">
          It works with its own settings in each box, and decides when to ask about commands and files.
        </Text>
      )}
      {inBox && !agent && !account && (
        <Text size="sm" c="dimmed">
          You sign in once in each box, the first time a session there uses it. Programs in that box can read
          the sign-in.
        </Text>
      )}
    </FormDialog>
  );
}
