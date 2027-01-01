import { Anchor, Button, Group, PasswordInput, Text, TextInput } from "@mantine/core";
import { Plug } from "lucide-react";
import { useState } from "react";
import { Copyable } from "../components/ui.tsx";
import { api, type Connection, send, useAction } from "../lib/api.ts";
import { type AddProps, type ConnectionKind, type EditProps, NewSecret } from "./fields.tsx";

/** Where a server sends the user back to, after they signed in on its own page. */
export const redirect = `${location.origin}/api/connections/signed-in`;

const about = ({ mcp }: Connection) =>
  mcp!.signsIn && !mcp!.signedIn ? "Not signed in" : new URL(mcp!.url).host;

export const mcp: ConnectionKind = { icon: Plug, about, Add: AddMcp, Edit: EditMcp };

function AddMcp({ service, field }: AddProps) {
  return (
    <>
      {!service.url && (
        <TextInput label="Address" placeholder="https://mcp.example.com/mcp" {...field("url")} />
      )}
      {service.help ? (
        <PasswordInput label="Token" description={service.help} autoComplete="off" {...field("secret")} />
      ) : (
        <Text size="sm" c="dimmed">
          If it needs a sign-in, its own page opens next.
        </Text>
      )}
      {!service.url && <OwnClient field={field} />}
    </>
  );
}

/** Few servers need this, so it stays closed until asked for. */
function OwnClient({ field }: Pick<AddProps, "field">) {
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <Anchor component="button" type="button" size="sm" ta="left" onClick={() => setOpen(true)}>
        It needs a client ID
      </Anchor>
    );
  return (
    <>
      <Text size="sm">Create an app at the service, and give it this address to send you back to:</Text>
      <Copyable label="Address" value={redirect} />
      <TextInput label="Client ID" autoComplete="off" {...field("client_id")} />
      <PasswordInput label="Client secret, if it has one" autoComplete="off" {...field("client_secret")} />
    </>
  );
}

function EditMcp({ connection, changes, onChange }: EditProps) {
  const { signsIn, signedIn } = connection.mcp!;
  const signIn = useAction(
    () => send(api.connections[":id"]["sign-in"].$post({ param: { id: connection.id }, json: { redirect } })),
    { onSuccess: ({ signIn }) => signIn && location.assign(signIn) },
  );
  if (!signsIn) return <NewSecret label="New token" changes={changes} onChange={onChange} />;
  return (
    <Group justify="space-between">
      <Text size="sm">{signedIn ? `Signed in at ${about(connection)}` : about(connection)}</Text>
      <Button onClick={() => signIn.mutate()} loading={signIn.isPending}>
        {signedIn ? "Sign in again" : "Sign in"}
      </Button>
    </Group>
  );
}
