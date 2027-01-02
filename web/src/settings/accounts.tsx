import { Box, Button, Input, Menu, PasswordInput, Text, TextInput } from "@mantine/core";
import { useInputState } from "@mantine/hooks";
import { useQuery } from "@tanstack/react-query";
import { PencilLine, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  type AgentCommands,
  kinds,
  type Service,
  serviceOf,
  services,
} from "../../../server/accounts/kinds.ts";
import { confirm, FormDialog } from "../components/dialogs.tsx";
import { Picker } from "../components/picker.tsx";
import { LoadedRows, More, Row, Section } from "../components/ui.tsx";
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
      <LoadedRows query={accounts} empty="No accounts yet.">
        {(account) => <AccountRow key={account.id} account={account} />}
      </LoadedRows>
      {adding && <AccountForm onClose={() => setAdding(false)} />}
    </Section>
  );
}

/** Which agent runs it, and how it is signed in to. */
const aboutOf = (account: Pick<Account, "kind" | "service">) => {
  const agent = serviceOf(account)?.agent;
  return [agent && `Runs in ${agent}.`, kinds[account.kind].about].filter(Boolean).join(" ");
};

function AccountRow({ account }: { account: Account }) {
  const [editing, setEditing] = useState(false);
  const param = { id: account.id };
  const remove = useAction(() => send(api.accounts[":id"].$delete({ param })));
  const { inBox } = kinds[account.kind];
  return (
    <>
      <Row
        title={account.name}
        about={[aboutOf(account), !inBox && new URL(account.url).host].filter(Boolean).join(" ")}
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
                    inBox
                      ? "Its folder is deleted in the boxes that are running now, with its sign-in. An agent that keeps its sign-in elsewhere stays signed in."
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
  {
    field: "sign_out",
    label: "Sign out",
    description: "Leave it empty if it has no such command, or one that asks questions.",
    placeholder: "agent logout",
  },
  {
    field: "ask_mode",
    label: "Its mode for Ask",
    description: "Leave both empty to choose among its own modes beside the model.",
    placeholder: "ask",
  },
  {
    field: "auto_mode",
    label: "Its mode for Auto",
    description: "One where the agent checks what it does by itself.",
    placeholder: "auto",
  },
] as const;

/** Another model than the session's own, such as a stronger one for a small model. */
function Reviewer(props: { account: Account; value: string; onChange: (model: string) => void }) {
  const { data, error } = useQuery(modelsOf(props.account.id, null));
  const choices = (data?.models ?? []).map((model) => ({ value: model, label: model }));
  // The one in use stays in the list when the account cannot be asked right now.
  if (props.value && props.value !== "nobody" && !data?.models.includes(props.value))
    choices.unshift({ value: props.value, label: props.value });
  return (
    <Input.Wrapper label="Model that checks commands" description="Used in Auto." error={error?.message}>
      <Box my={6}>
        <Picker
          label="Model that checks commands"
          choices={[
            { value: "", label: "The session's own" },
            { value: "nobody", label: "None, allow everything" },
            ...choices,
          ]}
          value={props.value}
          onChange={props.onChange}
        />
      </Box>
    </Input.Wrapper>
  );
}

/** Adds an account, or changes one. */
function AccountForm({ account, onClose }: { account?: Account; onClose: () => void }) {
  const [service, setService] = useState<Service | undefined>(account && serviceOf(account));
  const [name, setName] = useInputState(account?.name ?? "");
  const [url, setUrl] = useInputState(account?.url ?? "");
  const [key, setKey] = useInputState("");
  const [commands, setCommands] = useState<AgentCommands>({
    install: account?.install ?? "",
    command: account?.command ?? "",
    sign_in: account?.sign_in ?? "",
    sign_out: account?.sign_out ?? "",
    ask_mode: account?.ask_mode ?? "",
    auto_mode: account?.auto_mode ?? "",
  });
  const [reviewer, setReviewer] = useState(account?.reviewer ?? "");
  const computer =
    useQuery({ queryKey: ["computer"], queryFn: () => send(api.computer.$get()) }).data?.host ?? "localhost";
  const kind = account?.kind ?? service?.kind;
  const inBox = kind && kinds[kind].inBox;
  const own = service?.group === ownServer; // the address of any other is known
  const agent = service?.kind === "agent" && !service.command;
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
          : send(api.accounts.$post({ json: { ...json, service: service!.name } }));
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
          onChange={setUrl}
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
          onChange={setKey}
        />
      )}
      {kind && (
        <TextInput
          label="Name"
          description="Tells several of one kind apart."
          value={name}
          onChange={setName}
        />
      )}
      {account && service?.reviewer && <Reviewer account={account} value={reviewer} onChange={setReviewer} />}
      {kind && !account && (
        <Text size="sm" c="dimmed">
          {aboutOf({ kind, service: service!.name })} {service?.about}{" "}
          {inBox && "Programs in that box can read the sign-in."}
        </Text>
      )}
    </FormDialog>
  );
}
