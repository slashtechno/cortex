import { Button, Modal, Stack, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { AskText, confirm } from "../components/dialogs.tsx";
import { Copyable, IconButton, Loaded, Row, Rows, Section } from "../components/ui.tsx";
import { api, send, useAction, useLoginServer, useMe } from "../lib/api.ts";

/** Everybody has their own sessions, accounts and boxes. An admin adds and removes people, and could get into an account with a reset link. */
export function PeopleSettings() {
  const queries = useQueryClient();
  const me = useMe().data;
  const [adding, setAdding] = useState(false);
  const [link, setLink] = useState<string>();
  const [renaming, setRenaming] = useState<{ id: string; name: string }>();
  const { loginServer: server, only } = useLoginServer().data ?? {};
  const people = useQuery({ queryKey: ["users"], queryFn: () => send(api.users.$get()) });
  const reload = () => queries.invalidateQueries({ queryKey: ["users"] });
  const show = (invite: string) => setLink(`${location.origin}/invite/${invite}`);
  const invite = useAction((id: string) => send(api.users[":id"].invite.$post({ param: { id } })), {
    onSuccess: ({ invite }) => show(invite),
  });
  const signOut = useAction((id: string) => send(api.users[":id"]["sign-out"].$post({ param: { id } })), {
    onSuccess: () => notifications.show({ message: "Signed out in every browser." }),
  });
  const remove = useAction((id: string) => send(api.users[":id"].$delete({ param: { id } })), {
    onSuccess: reload,
  });
  return (
    <Section
      title="People"
      about="Each has their own sessions, accounts and connection to pouch."
      action={
        <Button leftSection={<Plus size={16} />} onClick={() => setAdding(true)}>
          Add
        </Button>
      }
    >
      <Loaded query={people}>
        {(list) => (
          <Rows>
            {list.map(({ id, name, admin, joined }) => (
              <Row
                key={id}
                title={id === me?.id ? `${name} (you)` : name}
                about={admin ? "Admin" : joined || server ? "Member" : "Has not joined yet"}
                right={
                  <>
                    {id !== me?.id && server && (
                      <Button onClick={() => signOut.mutate(id)}>Sign out everywhere</Button>
                    )}
                    {id !== me?.id && !only && (
                      <Button onClick={() => invite.mutate(id)}>
                        {joined ? "Reset password" : "New link"}
                      </Button>
                    )}
                    <IconButton
                      icon={Pencil}
                      label={`Rename ${name}`}
                      onClick={() => setRenaming({ id, name })}
                    />
                    {id !== me?.id && (
                      <IconButton
                        icon={Trash2}
                        label={`Remove ${name}`}
                        onClick={() =>
                          confirm(
                            `Remove ${name}?`,
                            "Their sessions, accounts and schedules are deleted for good. Their boxes stay on the pouch server.",
                            "Remove",
                            () => remove.mutate(id),
                          )
                        }
                      />
                    )}
                  </>
                }
              />
            ))}
          </Rows>
        )}
      </Loaded>
      {adding && (
        <AskText
          title="Add a person"
          label={server ? `Username at ${server}` : "Name"}
          button={only ? "Add" : "Create invitation"}
          onClose={() => setAdding(false)}
          onSubmit={async (name) => {
            const { invite } = await send(api.users.$post({ json: { name } }));
            if (invite) show(invite);
            await reload();
          }}
        />
      )}
      {renaming && (
        <AskText
          title={`Rename ${renaming.name}`}
          label={server ? `Username at ${server}` : "Name"}
          button="Save"
          initial={renaming.name}
          onClose={() => setRenaming(undefined)}
          onSubmit={async (name) => {
            await send(api.users[":id"].$patch({ param: { id: renaming.id }, json: { name } }));
            await queries.invalidateQueries();
          }}
        />
      )}
      {link && (
        <Modal opened onClose={() => setLink(undefined)} title="Send them this link">
          <Stack>
            <Copyable label="Link" value={link} />
            <Text size="sm" c="dimmed">
              It works once, within 7 days, and lets them choose a password. Whoever opens it can use their
              account. Using it turns off their authenticator app, deletes their passkeys and signs out their
              other browsers.
            </Text>
          </Stack>
        </Modal>
      )}
    </Section>
  );
}
