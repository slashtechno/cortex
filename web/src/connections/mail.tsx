import { Checkbox, Input, PasswordInput, ScrollArea, Stack, TextInput } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { Mail } from "lucide-react";
import { Loaded } from "../components/ui.tsx";
import { api, send } from "../lib/api.ts";
import { type AddProps, type ConnectionKind, type EditProps, NewSecret } from "./fields.tsx";

export const mail: ConnectionKind = {
  icon: Mail,
  name: "Mail",
  about: ({ mail }) => mail!.address,
  Add: AddMail,
  Edit: EditMail,
};

function AddMail({ service, field }: AddProps) {
  return (
    <>
      <TextInput label="Email address" type="email" {...field("address")} />
      <TextInput label="Your name, as others see it" {...field("sender")} />
      <PasswordInput
        label="App password"
        description={service.help}
        autoComplete="off"
        {...field("secret")}
      />
      {!service.servers && (
        <>
          <TextInput label="Incoming server (IMAP)" placeholder="imap.example.com" {...field("imap")} />
          <TextInput label="Outgoing server (SMTP)" placeholder="smtp.example.com" {...field("smtp")} />
          <TextInput label="User name, if it is not the address" {...field("user")} />
        </>
      )}
    </>
  );
}

function EditMail({ connection, changes, onChange }: EditProps) {
  const { sender, folders } = { ...connection.mail!, ...changes };
  const available = useQuery({
    queryKey: ["folders", connection.id],
    queryFn: () => send(api.connections[":id"].folders.$get({ param: { id: connection.id } })),
  });
  return (
    <>
      <TextInput
        label="Your name, as others see it"
        value={sender}
        onChange={(event) => onChange({ sender: event.currentTarget.value })}
      />
      <NewSecret label="New password" changes={changes} onChange={onChange} />
      <Input.Wrapper label="Folders agents may use">
        <Stack gap="xs" mt="xs">
          <Checkbox
            label="All folders"
            checked={folders === null}
            onChange={(event) => onChange({ folders: event.currentTarget.checked ? null : ["INBOX"] })}
          />
          {folders && (
            <Loaded query={available}>
              {(list) => (
                <ScrollArea.Autosize mah={180} type="auto">
                  <Checkbox.Group value={folders} onChange={(folders) => onChange({ folders })}>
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
    </>
  );
}
