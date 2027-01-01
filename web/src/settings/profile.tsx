import {
  Button,
  Group,
  Image,
  PasswordInput,
  Stack,
  Switch,
  Text,
  TextInput,
  useMantineColorScheme,
} from "@mantine/core";
import { type PublicKeyCredentialCreationOptionsJSON, startRegistration } from "@simplewebauthn/browser";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { zoneNamed, zones } from "../../../server/zones.ts";
import { Choose } from "../components/choose.tsx";
import { AskText, confirm, FormDialog } from "../components/dialogs.tsx";
import { Picker } from "../components/picker.tsx";
import { Empty, IconButton, Loaded, Row, Rows, Section } from "../components/ui.tsx";
import { api, queries as cache, send, useAction, useLoginServer, useMe } from "../lib/api.ts";
import { canNotify, usePush } from "../lib/push.ts";
import { browserZone, when } from "../lib/time.ts";

const here = zoneNamed(browserZone)?.name;
const zoneChoices = zones
  .map(({ name, alternativeName, mainCities, countryName, currentTimeFormat }) => ({
    value: name,
    label: countryName ? `${name.split("/").at(-1)!.replaceAll("_", " ")}, ${countryName}` : alternativeName,
    note: [`${alternativeName} ${currentTimeFormat.split(" ")[0]}`, ...mainCities].filter(Boolean).join(", "),
  }))
  .sort((a, b) => a.label.localeCompare(b.label));

export function ProfileSettings() {
  const me = useMe().data!;
  const { loginServer: server, only } = useLoginServer().data ?? {};
  const queries = useQueryClient();
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const [dialog, setDialog] = useState<"password" | "passkey" | "totp" | "no-totp">();
  const passkeys = useQuery({ queryKey: ["passkeys"], queryFn: () => send(api.passkeys.$get()) });
  const devices = useQuery({ queryKey: ["devices"], queryFn: () => send(api.devices.$get()) });
  const reload = () => queries.invalidateQueries();
  const removePasskey = useAction((id: string) => send(api.passkeys[":id"].$delete({ param: { id } })), {
    onSuccess: reload,
  });
  const signOutDevice = useAction((id: string) => send(api.devices[":id"].$delete({ param: { id } })), {
    onSuccess: reload,
  });
  const signOut = useAction(() => send(api.logout.$post()), { onSuccess: () => cache.resetQueries() });
  const setZone = useAction((timeZone: string) => send(api["time-zone"].$put({ json: { timeZone } })), {
    onSuccess: reload,
  });
  const close = () => setDialog(undefined);

  return (
    <Stack gap="xl">
      <Section title={me.name} action={<Button onClick={() => signOut.mutate()}>Sign out</Button>}>
        <Rows>
          {only ? (
            <Row title="Sign-in" about={`Your password and codes are kept by ${server}.`} />
          ) : (
            <>
              <Row title="Password" right={<Button onClick={() => setDialog("password")}>Change</Button>} />
              <Row
                title="Authenticator app"
                about={
                  me.hasTotp
                    ? "On. A password also needs a code from it."
                    : "Asks for a code after your password."
                }
                right={
                  <Button onClick={() => setDialog(me.hasTotp ? "no-totp" : "totp")}>
                    {me.hasTotp ? "Turn off" : "Set up"}
                  </Button>
                }
              />
            </>
          )}
          <Notifications />
          <Row
            title="Appearance"
            right={
              <Choose
                small
                label="Appearance"
                value={colorScheme}
                onChange={setColorScheme}
                choices={{ auto: "System", light: "Light", dark: "Dark" }}
              />
            }
          />
          <Row
            title="Time zone"
            about="For new schedules, mail and calendars, and the clock that agents see."
            right={
              <Group gap="xs" justify="flex-end">
                {here && me.timeZone !== here && (
                  <Button onClick={() => setZone.mutate(here)}>Use this browser's</Button>
                )}
                <Picker
                  label="Time zone"
                  choices={zoneChoices}
                  value={me.timeZone}
                  onChange={setZone.mutate}
                />
              </Group>
            }
          />
        </Rows>
      </Section>
      {!only && (
        <Section
          title="Passkeys"
          about="Sign in with your fingerprint, face or security key. No password or code is needed then."
          action={<Button onClick={() => setDialog("passkey")}>Add</Button>}
        >
          <Loaded query={passkeys}>
            {(list) =>
              list.length === 0 ? (
                <Empty>No passkeys yet.</Empty>
              ) : (
                <Rows>
                  {list.map(({ id, name, created_at }) => (
                    <Row
                      key={id}
                      title={name}
                      about={`Added ${when(created_at)}`}
                      right={
                        <IconButton
                          icon={Trash2}
                          label={`Remove ${name}`}
                          onClick={() =>
                            confirm(`Remove ${name}?`, "It no longer signs you in.", "Remove", () =>
                              removePasskey.mutate(id),
                            )
                          }
                        />
                      }
                    />
                  ))}
                </Rows>
              )
            }
          </Loaded>
        </Section>
      )}
      <Section title="Signed in">
        <Loaded query={devices}>
          {(list) => (
            <Rows>
              {list.map(({ id, label, current, created_at }) => (
                <Row
                  key={id}
                  title={browserName(label)}
                  about={current ? "This browser" : `Since ${when(created_at)}`}
                  right={!current && <Button onClick={() => signOutDevice.mutate(id)}>Sign out</Button>}
                />
              ))}
            </Rows>
          )}
        </Loaded>
      </Section>
      {dialog === "password" && <ChangePassword onClose={close} />}
      {dialog === "totp" && <SetUpTotp onClose={close} onDone={reload} />}
      {dialog === "no-totp" && <RemoveTotp onClose={close} onDone={reload} />}
      {dialog === "passkey" && (
        <AskText
          title="Add a passkey"
          label="Name it, so you know it later"
          button="Continue"
          initial={browserName(navigator.userAgent)}
          onClose={close}
          onSubmit={async (name) => {
            const options = await send(api.passkeys.start.$post());
            const response = await startRegistration({
              optionsJSON: options as PublicKeyCredentialCreationOptionsJSON,
            }).catch((error) => {
              throw new Error(
                error.name === "InvalidStateError"
                  ? "This device already has a passkey here"
                  : "No passkey was created",
              );
            });
            await send(api.passkeys.finish.$post({ json: { name, response } } as object));
            reload();
          }}
        />
      )}
    </Stack>
  );
}

function Notifications() {
  const { state, change } = usePush();
  const about = !canNotify
    ? "Not available here. They need HTTPS, and on an iPhone Cortex has to be on the home screen."
    : (change.error?.message ?? "When a session needs you or has a new result.");
  return (
    <Row
      title="Notifications on this device"
      about={about}
      right={
        <Switch
          aria-label="Notifications on this device"
          checked={state.data?.on ?? false}
          disabled={!state.data || change.isPending}
          onChange={(event) => change.mutate(event.currentTarget.checked)}
        />
      }
    />
  );
}

function ChangePassword({ onClose }: { onClose: () => void }) {
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  return (
    <FormDialog
      title="Change password"
      button="Change"
      onClose={onClose}
      onSubmit={() => send(api.password.$post({ json: { current, password } }))}
    >
      <PasswordInput
        label="Current password"
        autoComplete="current-password"
        value={current}
        onChange={(event) => setCurrent(event.currentTarget.value)}
      />
      <PasswordInput
        label="New password"
        description="At least 10 characters. Other browsers are signed out."
        autoComplete="new-password"
        value={password}
        onChange={(event) => setPassword(event.currentTarget.value)}
      />
    </FormDialog>
  );
}

function SetUpTotp({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [code, setCode] = useState("");
  const start = useQuery({
    queryKey: ["totp"],
    queryFn: () => send(api.totp.start.$post()),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
  });
  return (
    <FormDialog
      title="Set up an authenticator app"
      button="Turn on"
      onClose={onClose}
      onSubmit={async () => {
        await send(api.totp.finish.$post({ json: { secret: start.data!.secret, code } }));
        onDone();
      }}
    >
      <Loaded query={start}>
        {({ picture, secret }) => (
          <>
            <Text size="sm">Scan this with the app, or enter the key below it.</Text>
            <Image src={picture} alt="QR code" w={180} mx="auto" radius="md" />
            <TextInput value={secret} readOnly aria-label="Key" />
            <TextInput
              label="Code from the app"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(event) => setCode(event.currentTarget.value)}
            />
          </>
        )}
      </Loaded>
    </FormDialog>
  );
}

function RemoveTotp({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [password, setPassword] = useState("");
  return (
    <FormDialog
      title="Turn off the authenticator app"
      button="Turn off"
      onClose={onClose}
      onSubmit={async () => {
        await send(api.totp.remove.$post({ json: { password } }));
        onDone();
      }}
    >
      <PasswordInput
        label="Password"
        autoComplete="current-password"
        value={password}
        onChange={(event) => setPassword(event.currentTarget.value)}
      />
    </FormDialog>
  );
}

/** "Firefox on Android" is enough to tell devices apart. */
function browserName(agent: string) {
  const browser = [
    ["Edg/", "Edge"],
    ["Firefox/", "Firefox"],
    ["Chrome/", "Chrome"],
    ["Safari/", "Safari"],
  ].find(([mark]) => agent.includes(mark!))?.[1];
  const system = ["iPhone", "iPad", "Android", "Windows", "Mac", "Linux"].find((name) =>
    agent.includes(name),
  );
  return [browser ?? "Browser", system].filter(Boolean).join(" on ");
}
