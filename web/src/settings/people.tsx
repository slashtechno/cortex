import { Button, CopyButton, Group, Modal, Stack, Text, TextInput } from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { AskText, confirm } from "../components/dialogs.tsx";
import { IconButton, Loaded, Row, Rows, Section } from "../components/ui.tsx";
import { api, send, useAction, useMe } from "../lib/api.ts";

/** Everybody has their own sessions, accounts and boxes. An admin adds and removes people, and sees nothing of theirs. */
export function PeopleSettings() {
  const queries = useQueryClient();
  const me = useMe().data;
  const [adding, setAdding] = useState(false);
  const [link, setLink] = useState<string>();
  const people = useQuery({ queryKey: ["users"], queryFn: () => send(api.users.$get()) });
  const reload = () => queries.invalidateQueries({ queryKey: ["users"] });
  const show = (invite: string) => setLink(`${location.origin}/invite/${invite}`);
  const invite = useAction((id: string) => send(api.users[":id"].invite.$post({ param: { id } })), {
    onSuccess: ({ invite }) => show(invite),
  });
  const remove = useAction((id: string) => send(api.users[":id"].$delete({ param: { id } })), {
    onSuccess: reload,
  });
  return (
    <Section
      title="People"
      about="Each has their own sessions, accounts and connection to pouch. Nothing is shared."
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
                about={admin ? "Admin" : joined ? "Member" : "Has not joined yet"}
                right={
                  id !== me?.id && (
                    <>
                      <Button onClick={() => invite.mutate(id)}>
                        {joined ? "Reset password" : "New link"}
                      </Button>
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
                    </>
                  )
                }
              />
            ))}
          </Rows>
        )}
      </Loaded>
      {adding && (
        <AskText
          title="Add a person"
          label="Name"
          button="Make an invitation"
          onClose={() => setAdding(false)}
          onSubmit={async (name) => {
            show((await send(api.users.$post({ json: { name } }))).invite);
            await reload();
          }}
        />
      )}
      {link && (
        <Modal opened onClose={() => setLink(undefined)} title="Send them this link">
          <Stack>
            <TextInput
              value={link}
              readOnly
              aria-label="Link"
              onFocus={(event) => event.currentTarget.select()}
            />
            <Text size="sm" c="dimmed">
              It works once, for 7 days, and lets them choose a password.
            </Text>
            <Group justify="flex-end">
              <CopyButton value={link}>
                {({ copied, copy }) => (
                  <Button variant="filled" onClick={copy}>
                    {copied ? "Copied" : "Copy"}
                  </Button>
                )}
              </CopyButton>
            </Group>
          </Stack>
        </Modal>
      )}
    </Section>
  );
}
