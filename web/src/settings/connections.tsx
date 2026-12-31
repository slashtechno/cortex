import {
  Button,
  Checkbox,
  Group,
  Input,
  PasswordInput,
  ScrollArea,
  SegmentedControl,
  Stack,
  TagsInput,
  Text,
  TextInput,
} from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { Calendar, Mail, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { services } from "../../../server/connections/services.ts";
import { confirm, FormDialog } from "../components/dialogs.tsx";
import { Picker } from "../components/picker.tsx";
import { Empty, IconButton, Loaded, Row, Rows, Section } from "../components/ui.tsx";
import { api, type Connection, queries, send, useAction, useConnections } from "../lib/api.ts";

const icons = { mail: Mail, calendar: Calendar };

export function ConnectionSettings() {
  const connections = useConnections();
  const [adding, setAdding] = useState(false);
  const [opened, setOpened] = useState<string>();
  const remove = useAction((id: string) => send(api.connections[":id"].$delete({ param: { id } })));
  const connection = connections.data?.find(({ id }) => id === opened);
  return (
    <Section
      title="Connections"
      about="What agents in all your boxes can use. Passwords stay in Cortex."
      action={
        <Button leftSection={<Plus size={16} />} onClick={() => setAdding(true)}>
          Add
        </Button>
      }
    >
      <Loaded query={connections}>
        {(list) =>
          list.length === 0 ? (
            <Empty>No connections yet. Add your mail or a calendar.</Empty>
          ) : (
            <Rows>
              {list.map(({ id, name, kind, mail }) => {
                const Icon = icons[kind];
                return (
                  <Row
                    key={id}
                    icon={<Icon size={18} strokeWidth={1.75} />}
                    title={name}
                    about={mail?.address ?? "Read only"}
                    onClick={() => setOpened(id)}
                    right={
                      <IconButton
                        icon={Trash2}
                        label={`Remove ${name}`}
                        onClick={() =>
                          confirm(
                            `Remove ${name}?`,
                            "Agents can no longer use it. Nothing in it is deleted.",
                            "Remove",
                            () => remove.mutate(id),
                          )
                        }
                      />
                    }
                  />
                );
              })}
            </Rows>
          )
        }
      </Loaded>
      {adding && (
        <AddConnection
          onClose={() => setAdding(false)}
          onAdded={async (id) => {
            await queries.invalidateQueries({ queryKey: ["connections"] });
            setOpened(id);
          }}
        />
      )}
      {connection && (
        <EditConnection key={connection.id} connection={connection} onClose={() => setOpened(undefined)} />
      )}
    </Section>
  );
}

function AddConnection({ onClose, onAdded }: { onClose: () => void; onAdded: (id: string) => unknown }) {
  const [service, setService] = useState<(typeof services)[number]>();
  const [typed, setTyped] = useState({
    name: "",
    address: "",
    sender: "",
    user: "",
    secret: "",
    imap: "",
    smtp: "",
  });
  const field = (name: keyof typeof typed) => ({
    value: typed[name],
    onChange: (event: { currentTarget: { value: string } }) => {
      const { value } = event.currentTarget;
      setTyped((typed) => ({ ...typed, [name]: value }));
    },
  });
  const { name, address, sender, user, secret, imap, smtp } = typed;
  const isMail = service?.kind === "mail";
  return (
    <FormDialog
      title="Add a connection"
      button="Add"
      onClose={onClose}
      disabled={!service || !name.trim() || !secret || (isMail && (!address || !imap || !smtp))}
      onSubmit={async () => {
        const json = isMail
          ? { kind: "mail" as const, name, address, sender, user, secret, imap, smtp }
          : { kind: "calendar" as const, name, link: secret };
        const { id } = await send(api.connections.$post({ json }));
        await onAdded(id);
      }}
    >
      <div>
        <Picker
          label="Choose a service"
          choices={services.map(({ name }) => ({ value: name, label: name }))}
          value={service?.name ?? null}
          onChange={(name) => {
            const chosen = services.find((service) => service.name === name)!;
            setService(chosen);
            const short = { mail: "Mail", calendar: "Calendar" }[chosen.kind];
            setTyped((typed) => ({ ...typed, name: short, imap: "", smtp: "", ...chosen.servers }));
          }}
        />
      </div>
      {isMail && (
        <>
          <TextInput label="Email address" type="email" {...field("address")} />
          <TextInput label="Your name, as others see it" {...field("sender")} />
        </>
      )}
      {service && (
        <PasswordInput
          label={isMail ? "App password" : "Link"}
          description={service.help}
          autoComplete="off"
          {...field("secret")}
        />
      )}
      {isMail && !service.servers && (
        <>
          <TextInput label="Incoming server (IMAP)" placeholder="imap.example.com" {...field("imap")} />
          <TextInput label="Outgoing server (SMTP)" placeholder="smtp.example.com" {...field("smtp")} />
          <TextInput label="User name, if it is not the address" {...field("user")} />
        </>
      )}
      {service && <TextInput label="Name" description="What you and agents call it." {...field("name")} />}
    </FormDialog>
  );
}

function EditConnection({ connection, onClose }: { connection: Connection; onClose: () => void }) {
  const { id, mail, tools } = connection;
  const param = { id };
  const [name, setName] = useState(connection.name);
  const [secret, setSecret] = useState("");
  const [sender, setSender] = useState(mail?.sender ?? "");
  const [folders, setFolders] = useState(mail?.folders ?? null);
  const [recipients, setRecipients] = useState(mail?.recipients ?? []);
  const [rules, setRules] = useState(Object.fromEntries(tools.map(({ name, rule }) => [name, rule])));
  const available = useQuery({
    queryKey: ["folders", id],
    queryFn: () => send(api.connections[":id"].folders.$get({ param })),
    enabled: Boolean(mail),
  });
  return (
    <FormDialog
      title={connection.name}
      button="Save"
      onClose={onClose}
      disabled={!name.trim()}
      onSubmit={() =>
        send(
          api.connections[":id"].$patch({
            param,
            json: { name, rules, ...(mail && { sender, folders, recipients }), ...(secret && { secret }) },
          }),
        )
      }
    >
      <TextInput label="Name" value={name} onChange={(event) => setName(event.currentTarget.value)} />
      {mail && (
        <TextInput
          label="Your name, as others see it"
          value={sender}
          onChange={(event) => setSender(event.currentTarget.value)}
        />
      )}
      {mail && (
        <Input.Wrapper label="Folders agents may use">
          <Stack gap="xs" mt="xs">
            <Checkbox
              label="All folders"
              checked={folders === null}
              onChange={(event) => setFolders(event.currentTarget.checked ? null : ["INBOX"])}
            />
            {folders && (
              <Loaded query={available}>
                {(list) => (
                  <ScrollArea.Autosize mah={180} type="auto">
                    <Checkbox.Group value={folders} onChange={setFolders}>
                      <Stack gap="xs" pl="lg">
                        {list.map((folder) => (
                          <Checkbox key={folder} value={folder} label={folder} />
                        ))}
                      </Stack>
                    </Checkbox.Group>
                  </ScrollArea.Autosize>
                )}
              </Loaded>
            )}
          </Stack>
        </Input.Wrapper>
      )}
      {mail && folders && (
        <TagsInput
          label="And mail to these addresses, in any folder"
          description="Such as robin@example.com, or @example.com for everyone there."
          value={recipients}
          onChange={setRecipients}
        />
      )}
      <Input.Wrapper label="Tools" description="In Strict, whatever changes something always asks.">
        <Stack gap="xs" mt="xs">
          {tools.map(({ name, reads }) => (
            <ToolRule
              key={name}
              name={name}
              choices={reads ? ["off", "allow"] : ["off", "ask", "allow"]}
              value={rules[name]!}
              onChange={(rule) => setRules({ ...rules, [name]: rule })}
            />
          ))}
        </Stack>
      </Input.Wrapper>
      <PasswordInput
        label={mail ? "New password" : "New link"}
        placeholder="Unchanged"
        autoComplete="off"
        value={secret}
        onChange={(event) => setSecret(event.currentTarget.value)}
      />
    </FormDialog>
  );
}

type Rule = Connection["tools"][number]["rule"];
const words: Record<Rule, string> = { off: "Off", ask: "Ask", allow: "Allow" };

const ToolRule = (props: { name: string; choices: Rule[]; value: Rule; onChange: (rule: Rule) => void }) => (
  <Group justify="space-between" wrap="nowrap">
    <Text size="sm">{props.name}</Text>
    <SegmentedControl
      size="xs"
      aria-label={props.name}
      value={props.value}
      onChange={(rule) => props.onChange(rule as Rule)}
      data={props.choices.map((value) => ({ value, label: words[value] }))}
    />
  </Group>
);
