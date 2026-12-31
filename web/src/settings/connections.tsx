import {
  Button,
  Checkbox,
  Code,
  Group,
  Input,
  List,
  PasswordInput,
  ScrollArea,
  Stack,
  TagsInput,
  Text,
  TextInput,
} from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { Calendar, Download, Globe, Mail, Plug, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { services } from "../../../server/connections/services.ts";
import { ChooseRow } from "../components/choose.tsx";
import { confirm, FormDialog } from "../components/dialogs.tsx";
import { Picker } from "../components/picker.tsx";
import { Copyable, Empty, IconButton, Loaded, Problem, Row, Rows, Section } from "../components/ui.tsx";
import { api, type Connection, queries, send, useAction, useConnections } from "../lib/api.ts";

const icons = { mail: Mail, calendar: Calendar, browser: Globe, mcp: Plug };

/** Where an MCP server sends the user back to. */
const redirect = `${location.origin}/api/connections/signed-in`;

export function ConnectionSettings() {
  const connections = useConnections();
  const [adding, setAdding] = useState(false);
  // A server that signed the user in on its own page leads back here with one of these.
  const [params, setParams] = useSearchParams();
  const opened = params.get("open");
  const problem = params.get("problem");
  const setOpened = (id?: string) => setParams(id ? { open: id } : {}, { replace: true });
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
      <Problem error={problem ? new Error(problem) : null} />
      <Loaded query={connections}>
        {(list) =>
          list.length === 0 ? (
            <Empty>No connections yet. Add your mail, a calendar or a service such as Notion.</Empty>
          ) : (
            <Rows>
              {list.map(({ id, name, kind, mail, mcp, browser }) => {
                const Icon = icons[kind];
                return (
                  <Row
                    key={id}
                    icon={<Icon size={18} strokeWidth={1.75} />}
                    title={name}
                    about={
                      mail?.address ?? (mcp ? aboutMcp(mcp) : browser ? aboutBrowser(browser) : "Read only")
                    }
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

const aboutMcp = ({ url, signsIn, signedIn }: NonNullable<Connection["mcp"]>) =>
  signsIn && !signedIn ? "Not signed in" : new URL(url).host;

const aboutBrowser = ({ connected }: NonNullable<Connection["browser"]>) =>
  connected ? "Connected" : "Not connected";

function AddConnection({ onClose, onAdded }: { onClose: () => void; onAdded: (id: string) => unknown }) {
  const [service, setService] = useState<(typeof services)[number]>();
  const [typed, setTyped] = useState({
    name: "",
    address: "",
    sender: "",
    user: "",
    secret: "",
    url: "",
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
  const { name, address, sender, user, secret, url, imap, smtp } = typed;
  const isMail = service?.kind === "mail";
  const isMcp = service?.kind === "mcp";
  const isBrowser = service?.kind === "browser";
  const missing =
    !name.trim() ||
    (isMcp ? !url || (service.token && !secret) : !isBrowser && !secret) ||
    (isMail && (!address || !imap || !smtp));
  return (
    <FormDialog
      title="Add a connection"
      button="Add"
      onClose={onClose}
      disabled={!service || missing}
      onSubmit={async () => {
        const json = isMail
          ? { kind: "mail" as const, name, address, sender, user, secret, imap, smtp }
          : isMcp
            ? { kind: "mcp" as const, name, url, secret, redirect }
            : isBrowser
              ? { kind: "browser" as const, name }
              : { kind: "calendar" as const, name, link: secret };
        const { id, signIn } = await send(api.connections.$post({ json }));
        if (signIn) location.assign(signIn);
        else await onAdded(id);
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
            const short = {
              mail: "Mail",
              calendar: "Calendar",
              browser: "My browser",
              mcp: chosen.url ? chosen.name : "",
            };
            setTyped((typed) => ({
              ...{ ...typed, name: short[chosen.kind], url: chosen.url ?? "", imap: "", smtp: "" },
              ...chosen.servers,
            }));
          }}
        />
      </div>
      {isMail && (
        <>
          <TextInput label="Email address" type="email" {...field("address")} />
          <TextInput label="Your name, as others see it" {...field("sender")} />
        </>
      )}
      {isMcp && !service.url && (
        <TextInput label="Address" placeholder="https://mcp.example.com/mcp" {...field("url")} />
      )}
      {service?.help && (
        <PasswordInput
          label={{ mail: "App password", calendar: "Link", mcp: "Token", browser: "" }[service.kind]}
          description={service.help}
          autoComplete="off"
          {...field("secret")}
        />
      )}
      {isMcp && !service.token && (
        <Text size="sm" c="dimmed">
          If it needs a sign-in, its own page opens next.
        </Text>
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

/** How to connect the extension. */
function Pairing({ browser }: { browser: NonNullable<Connection["browser"]> }) {
  const link = `${location.origin}/api/browser/${browser.secret}`;
  if (browser.connected)
    return <Text size="sm">Connected. Agents can use the sites you allow in its Cortex button.</Text>;
  return (
    <Stack gap="xs">
      <Text size="sm">For Chrome, Edge, Brave and others like them, on a computer:</Text>
      <List type="ordered" size="sm" spacing={6}>
        <List.Item>
          Download the extension and unpack it.{" "}
          <Button component="a" href="/api/extension" size="xs" leftSection={<Download size={14} />}>
            Download
          </Button>
        </List.Item>
        <List.Item>
          Open <Code>chrome://extensions</Code>, turn on Developer mode, and choose the folder with Load
          unpacked.
        </List.Item>
        <List.Item>Press the Cortex button there and paste this link:</List.Item>
      </List>
      <Copyable label="Link" value={link} />
    </Stack>
  );
}

function EditConnection({ connection, onClose }: { connection: Connection; onClose: () => void }) {
  const { id, mail, mcp, browser, tools } = connection;
  const param = { id };
  const [name, setName] = useState(connection.name);
  const [secret, setSecret] = useState("");
  const [sender, setSender] = useState(mail?.sender ?? "");
  const [folders, setFolders] = useState(mail?.folders ?? null);
  const [recipients, setRecipients] = useState(mail?.recipients ?? []);
  const [rules, setRules] = useState(Object.fromEntries(tools.map(({ name, rule }) => [name, rule])));
  const changedRules = Object.fromEntries(
    tools.flatMap(({ name, usual }) => (rules[name] && rules[name] !== usual ? [[name, rules[name]]] : [])),
  );
  const signIn = useAction(
    () => send(api.connections[":id"]["sign-in"].$post({ param, json: { redirect } })),
    { onSuccess: ({ signIn }) => signIn && location.assign(signIn) },
  );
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
            json: {
              name,
              rules: changedRules,
              ...(mail && { sender, folders, recipients }),
              ...(secret && { secret }),
            },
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
      {browser && <Pairing browser={browser} />}
      {mcp?.signsIn && (
        <Group justify="space-between">
          <Text size="sm">{mcp.signedIn ? `Signed in at ${new URL(mcp.url).host}` : aboutMcp(mcp)}</Text>
          <Button onClick={() => signIn.mutate()} loading={signIn.isPending}>
            {mcp.signedIn ? "Sign in again" : "Sign in"}
          </Button>
        </Group>
      )}
      <Input.Wrapper
        label="Tools"
        description="A session that asks before every change does so whatever you choose here."
      >
        <Stack gap="xs" mt="xs">
          {tools.map(({ name, reads, usual }) => (
            <ChooseRow
              key={name}
              label={name}
              choices={{ off: "Off", ...(!reads && { ask: "Ask" }), allow: "Allow" }}
              usual={usual}
              value={rules[name] ?? usual}
              onChange={(rule) => setRules({ ...rules, [name]: rule })}
            />
          ))}
        </Stack>
      </Input.Wrapper>
      {!mcp?.signsIn && !browser && (
        <PasswordInput
          label={
            { mail: "New password", calendar: "New link", mcp: "New token", browser: "" }[connection.kind]
          }
          placeholder="Unchanged"
          autoComplete="off"
          value={secret}
          onChange={(event) => setSecret(event.currentTarget.value)}
        />
      )}
    </FormDialog>
  );
}
