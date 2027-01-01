import { Button, Input, Menu, Modal, Stack, Text, TextInput } from "@mantine/core";
import { useInputState } from "@mantine/hooks";
import { PencilLine, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { type Kind, type Service, services } from "../../../server/connections/services.ts";
import { ChooseRow } from "../components/choose.tsx";
import { confirm, FormDialog } from "../components/dialogs.tsx";
import { Picker } from "../components/picker.tsx";
import { LoadedRows, More, Problem, Row, Section } from "../components/ui.tsx";
import { browser, Pairing } from "../connections/browser.tsx";
import { calendar } from "../connections/calendar.tsx";
import { type Changes, type ConnectionKind, nothingTyped } from "../connections/fields.tsx";
import { mail } from "../connections/mail.tsx";
import { mcp, redirect } from "../connections/mcp.tsx";
import { api, type Connection, queries, send, useAction, useConnections } from "../lib/api.ts";

/** What differs between kinds is in the file of each. */
const kinds: Record<Kind, ConnectionKind> = { mail, calendar, browser, mcp };

export function ConnectionSettings() {
  const connections = useConnections();
  const [adding, setAdding] = useState(false);
  const [pairing, setPairing] = useState<string>();
  // A server that signed the user in on its own page leads back here with one of these.
  const [params, setParams] = useSearchParams();
  const opened = params.get("open");
  const problem = params.get("problem");
  const setOpened = (id?: string) => setParams(id ? { open: id } : {}, { replace: true });
  const remove = useAction((id: string) => send(api.connections[":id"].$delete({ param: { id } })));
  const connection = connections.data?.find(({ id }) => id === opened);
  const paired = connections.data?.find(({ id }) => id === pairing);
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
      <LoadedRows
        query={connections}
        empty="No connections yet. Add your mail, a calendar, your own browser or a service such as Notion."
      >
        {(connection) => {
          const { id, name } = connection;
          const { icon: Icon, about } = kinds[connection.kind];
          return (
            <Row
              key={id}
              icon={<Icon size={18} strokeWidth={1.75} />}
              title={name}
              about={about(connection)}
              onClick={() => setOpened(id)}
              right={
                <More label={`Options for ${name}`}>
                  <Menu.Item leftSection={<PencilLine size={16} />} onClick={() => setOpened(id)}>
                    Edit
                  </Menu.Item>
                  <Menu.Item
                    color="red"
                    leftSection={<Trash2 size={16} />}
                    onClick={() =>
                      confirm(
                        `Remove ${name}?`,
                        "Agents can no longer use it. Nothing in it is deleted.",
                        "Remove",
                        () => remove.mutate(id),
                      )
                    }
                  >
                    Remove
                  </Menu.Item>
                </More>
              }
            />
          );
        }}
      </LoadedRows>
      {adding && (
        <AddConnection
          onClose={() => setAdding(false)}
          onAdded={async (id, kind) => {
            await queries.invalidateQueries({ queryKey: ["connections"] });
            if (kind === "browser") setPairing(id);
            else setOpened(id);
          }}
        />
      )}
      {paired && (
        <Modal opened title="Connect your browser" onClose={() => setPairing(undefined)}>
          <Pairing connection={paired} />
        </Modal>
      )}
      {connection && (
        <EditConnection key={connection.id} connection={connection} onClose={() => setOpened(undefined)} />
      )}
    </Section>
  );
}

function AddConnection({
  onClose,
  onAdded,
}: {
  onClose: () => void;
  onAdded: (id: string, kind: Kind) => unknown;
}) {
  const [service, setService] = useState<Service>();
  const [typed, setTyped] = useState(nothingTyped);
  const field = (name: keyof typeof typed) => ({
    value: typed[name],
    onChange: (event: { currentTarget: { value: string } }) => {
      const { value } = event.currentTarget;
      setTyped((typed) => ({ ...typed, [name]: value }));
    },
  });
  const choose = (name: string) => {
    const chosen = services.find((service) => service.name === name)!;
    setService(chosen);
    // A password typed for one service must not go to another.
    setTyped(({ address, sender }) => ({
      ...nothingTyped,
      address,
      sender,
      name: kinds[chosen.kind].name ?? (chosen.url ? chosen.name : ""),
      url: chosen.url ?? "",
      ...chosen.servers,
    }));
  };
  const kind = service && kinds[service.kind];
  return (
    <FormDialog
      title="Add a connection"
      button="Add"
      onClose={onClose}
      disabled={!service || (service.token && !typed.secret)}
      onSubmit={async () => {
        const json = { ...typed, kind: service!.kind, redirect };
        const { id, signIn } = await send(api.connections.$post({ json }));
        if (signIn) location.assign(signIn);
        else await onAdded(id, service!.kind);
      }}
    >
      <div>
        <Picker
          label="Choose a service"
          choices={services.map(({ name }) => ({ value: name, label: name }))}
          value={service?.name ?? null}
          onChange={choose}
        />
      </div>
      {service && kind && (
        <>
          <kind.Add service={service} field={field} />
          <TextInput label="Name" description="What you and agents call it." {...field("name")} />
          <Text size="sm" c="dimmed">
            Agents in every box can use it. Turn it off for a box in the settings of that box.
          </Text>
        </>
      )}
    </FormDialog>
  );
}

function EditConnection({ connection, onClose }: { connection: Connection; onClose: () => void }) {
  const { id, tools } = connection;
  const { Edit } = kinds[connection.kind];
  const [name, setName] = useInputState(connection.name);
  const [changes, setChanges] = useState<Changes>({});
  const [rules, setRules] = useState(Object.fromEntries(tools.map(({ name, rule }) => [name, rule])));
  const changedRules = Object.fromEntries(
    tools.flatMap(({ name, usual }) => (rules[name] && rules[name] !== usual ? [[name, rules[name]]] : [])),
  );
  return (
    <FormDialog
      title={connection.name}
      button="Save"
      onClose={onClose}
      disabled={!name.trim()}
      onSubmit={() =>
        send(
          api.connections[":id"].$patch({ param: { id }, json: { name, rules: changedRules, ...changes } }),
        )
      }
    >
      <TextInput label="Name" value={name} onChange={setName} />
      <Edit
        connection={connection}
        changes={changes}
        onChange={(more) => setChanges((changes) => ({ ...changes, ...more }))}
      />
      <Input.Wrapper
        label="Tools"
        description="Off is off for every session. One set to Ask also asks before changes you allow here."
      >
        <Stack gap="xs" mt="xs">
          {tools.map(({ name, reads, usual, exception }) => (
            <ChooseRow
              key={name}
              label={name}
              about={(rules[name] ?? usual) === "ask" ? exception : undefined}
              choices={{ off: "Off", ...(!reads && { ask: "Ask" }), allow: "Allow" }}
              usual={usual}
              value={rules[name] ?? usual}
              onChange={(rule) => setRules({ ...rules, [name]: rule })}
            />
          ))}
        </Stack>
      </Input.Wrapper>
    </FormDialog>
  );
}
