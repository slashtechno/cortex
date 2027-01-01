import { Anchor, Button, Group, Loader, Stack, Text, TextInput } from "@mantine/core";
import { useInputState } from "@mantine/hooks";
import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { Loaded, Problem, Row, Rows, Section } from "../components/ui.tsx";
import { api, send, useAction, usePouch } from "../lib/api.ts";

export function PouchSettings() {
  const pouch = usePouch();
  const [changing, setChanging] = useState(false);
  return (
    <Section title="Pouch" about="The server that makes your boxes.">
      <Loaded query={pouch}>
        {({ url, suggested }) =>
          url && !changing ? (
            <Rows>
              <Row
                title={url}
                about="Connected"
                right={<Button onClick={() => setChanging(true)}>Change</Button>}
              />
            </Rows>
          ) : (
            <Connect suggested={url ?? suggested} onDone={() => setChanging(false)} />
          )
        }
      </Loaded>
    </Section>
  );
}

/** Works with every pouch server: the user approves Cortex on its own page, however they sign in there. */
function Connect({ suggested, onDone }: { suggested: string; onDone: () => void }) {
  const queries = useQueryClient();
  const navigate = useNavigate();
  const [url, setUrl] = useInputState(suggested);
  const start = useAction(() => send(api.pouch.start.$post({ json: { url } })), { shown: true });
  const { data: login } = start;
  const [problem, setProblem] = useState<Error>();

  useEffect(() => {
    setProblem(undefined); // of an earlier try
    if (!login) return;
    let stopped = false;
    (async () => {
      while (!stopped) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const { approved } = await send(
          api.pouch.finish.$post({ json: { url: login.server, secret: login.secret } }),
        );
        if (!approved || stopped) continue;
        await queries.invalidateQueries();
        onDone();
        navigate("/");
        return;
      }
    })().catch(setProblem);
    return () => {
      stopped = true;
    };
  }, [login, queries, navigate, onDone]);

  if (login)
    return (
      <Stack align="flex-start">
        <Text>Open pouch and approve this code:</Text>
        <Text ff="monospace" fz={24} fw={600}>
          {login.code}
        </Text>
        <Button
          component="a"
          href={login.url}
          target="_blank"
          rel="noreferrer"
          variant="filled"
          rightSection={<ExternalLink size={15} />}
        >
          Open pouch
        </Button>
        {problem ? (
          <Problem error={problem} />
        ) : (
          <Group gap="xs">
            <Loader size="xs" />
            <Text size="sm" c="dimmed">
              Waiting until you have approved it
            </Text>
          </Group>
        )}
        <Anchor component="button" size="sm" onClick={() => start.reset()}>
          Use another server
        </Anchor>
      </Stack>
    );
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        start.mutate();
      }}
    >
      <Stack>
        <TextInput
          label="Address of the pouch server"
          placeholder="https://pouch.example.com"
          value={url}
          onChange={setUrl}
        />
        <Problem error={start.error} />
        <Group>
          <Button type="submit" variant="filled" loading={start.isPending} disabled={!url}>
            Connect
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
