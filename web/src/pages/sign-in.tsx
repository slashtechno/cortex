import {
  Button,
  Center,
  Divider,
  Paper,
  PasswordInput,
  PinInput,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { type PublicKeyCredentialRequestOptionsJSON, startAuthentication } from "@simplewebauthn/browser";
import { useQuery } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { Loaded, Problem, Waiting } from "../components/ui.tsx";
import { api, queries, send, useAction, useLoginServer } from "../lib/api.ts";

const Card = ({ title, children }: { title: string; children: ReactNode }) => (
  <Center mih="100%" p="md" bg="var(--side)">
    <Paper withBorder p="xl" w={360} maw="100%" radius="lg">
      <Stack>
        <Title order={1} size="h3">
          {title}
        </Title>
        {children}
      </Stack>
    </Paper>
  </Center>
);

const enter = () => queries.resetQueries();

export function SignInPage() {
  const server = useLoginServer();
  if (!server.data)
    return (
      <Card title="Cortex">
        <Loaded query={server}>{() => null}</Loaded>
      </Card>
    );
  const { loginServer, only } = server.data;
  const through = loginServer && <ThroughServer name={loginServer} />;
  return only ? <Card title="Cortex">{through}</Card> : <OwnSignIn>{through}</OwnSignIn>;
}

/** The page the user wanted, for when they are back from the login server. */
const wanted = "wanted";

function ThroughServer({ name }: { name: string }) {
  const start = useAction(() => send(api.oidc.start.$post()), {
    onSuccess: ({ url }) => {
      sessionStorage.setItem(wanted, location.href); // whole: a path that begins with // would lead to another site
      location.assign(url);
    },
    shown: true,
  });
  return (
    <>
      <Button variant="filled" onClick={() => start.mutate()} loading={start.isPending}>
        Sign in
      </Button>
      <Text size="sm" c="dimmed" ta="center" style={{ overflowWrap: "anywhere" }}>
        Through {name}
      </Text>
      <Problem error={start.error} />
    </>
  );
}

/** Where the login server sends the browser back to. */
export function ReturnPage() {
  const { mutate, error } = useAction(
    () => send(api.oidc.finish.$post({ json: { search: location.search } })),
    { onSuccess: () => location.replace(sessionStorage.getItem(wanted) ?? "/"), shown: true },
  );
  useEffect(() => mutate(), [mutate]);
  return (
    <Card title={error ? "That did not work" : "Signing in"}>
      {error ? (
        <>
          <Problem error={error} />
          <Button onClick={() => location.replace("/")}>Try again</Button>
        </>
      ) : (
        <Waiting />
      )}
    </Card>
  );
}

function OwnSignIn({ children }: { children: ReactNode }) {
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [needsCode, setNeedsCode] = useState(false);

  const signIn = useAction((code: string) => send(api.login.$post({ json: { name, password, code } })), {
    onSuccess: (answer) => (answer.needsCode ? setNeedsCode(true) : enter()),
    shown: true,
  });
  const passkey = useAction(
    async () => {
      const options = await send(api.passkey.start.$post());
      const response = await startAuthentication({
        optionsJSON: options as PublicKeyCredentialRequestOptionsJSON,
      }).catch(() => {
        throw new Error("No passkey was used");
      });
      await send(api.passkey.finish.$post({ json: response } as object));
    },
    { onSuccess: enter, shown: true },
  );

  if (needsCode)
    return (
      <Card title="Enter your code">
        <Text size="sm" c="dimmed">
          The six digits in your authenticator app.
        </Text>
        <PinInput
          key={signIn.submittedAt} // empty again after a wrong one
          length={6}
          type="number"
          oneTimeCode
          autoFocus
          aria-label="Code"
          onComplete={(code) => signIn.mutate(code)}
          error={signIn.isError}
        />
        <Problem error={signIn.error} />
      </Card>
    );

  return (
    <Card title="Cortex">
      {children}
      {children && <Divider label="or" />}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          signIn.mutate("");
        }}
      >
        <Stack>
          <TextInput
            label="Name"
            autoComplete="username"
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            required
            withAsterisk={false}
          />
          <PasswordInput
            label="Password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.currentTarget.value)}
            required
            withAsterisk={false}
          />
          <Button type="submit" variant={children ? "default" : "filled"} loading={signIn.isPending}>
            Sign in
          </Button>
        </Stack>
      </form>
      <Divider label="or" />
      <Button
        leftSection={<KeyRound size={16} />}
        onClick={() => passkey.mutate()}
        loading={passkey.isPending}
      >
        Use a passkey
      </Button>
      <Problem error={signIn.error ?? passkey.error} />
    </Card>
  );
}

export function InvitePage() {
  const { token = "" } = useParams();
  const navigate = useNavigate();
  const server = useLoginServer().data?.loginServer;
  const [chosenName, setName] = useState<string>();
  const [password, setPassword] = useState("");
  const invite = useQuery({
    queryKey: ["invite", token],
    queryFn: () => send(api.invite[":token"].$get({ param: { token } })),
    retry: false,
  });
  const name = chosenName ?? invite.data?.name ?? "";
  const accept = useAction(
    () => send(api.invite[":token"].$post({ param: { token }, json: { name, password } })),
    {
      onSuccess: async () => {
        navigate("/", { replace: true });
        await enter();
      },
      shown: true,
    },
  );
  return (
    <Card title="Welcome to Cortex">
      <Loaded query={invite}>
        {() => (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              accept.mutate();
            }}
          >
            <Stack>
              <TextInput
                label="Name"
                value={name}
                readOnly={Boolean(server)}
                onChange={(event) => setName(event.currentTarget.value)}
                autoComplete="username"
                description="You sign in with this."
              />
              <PasswordInput
                label="Choose a password"
                description="At least 10 characters."
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.currentTarget.value)}
                data-autofocus
              />
              <Problem error={accept.error} />
              <Button
                type="submit"
                variant="filled"
                loading={accept.isPending}
                disabled={!name.trim() || password.length < 10}
              >
                Continue
              </Button>
            </Stack>
          </form>
        )}
      </Loaded>
    </Card>
  );
}
