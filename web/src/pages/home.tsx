import { Box, Menu, Stack, Text, TextInput } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Box as BoxIcon, Folder, Search } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { ChooseFolder, shortPath, usualFolder } from "../box/choose-folder.tsx";
import { NewBox } from "../box/new-box.tsx";
import { Composer, type Mode } from "../components/composer.tsx";
import { ModelPicker } from "../components/model-picker.tsx";
import { Picker } from "../components/picker.tsx";
import { SessionRow } from "../components/session-row.tsx";
import { Tag } from "../components/tag.tsx";
import { Empty, Loaded, Page, Rows, Section, TextLink } from "../components/ui.tsx";
import { api, type Session, send, useAccounts, useBoxes, usePouch, useSessions } from "../lib/api.ts";

export function HomePage() {
  const sessions = useSessions();
  const [words, setWords] = useState("");
  return (
    <Page title="Home">
      <Loaded query={sessions}>
        {(all) => {
          const open = all.filter(({ archived }) => !archived);
          const needs = open.filter(({ waiting }) => waiting);
          const fresh = open.filter(({ waiting, working, seen }) => !waiting && !working && !seen);
          const working = open.filter(({ waiting, working }) => working && !waiting);
          const lists = (
            <>
              <List title="Needs you" sessions={needs} />
              <List title="New results" sessions={fresh} />
              <List title="Working" sessions={working} />
              {/* Wider screens have them in the sidebar. */}
              <Box hiddenFrom="sm">
                <List
                  title="Earlier"
                  sessions={open.filter(({ waiting, working, seen }) => !waiting && !working && seen)}
                />
              </Box>
              {needs.length + fresh.length + working.length === 0 && open.length > 0 && (
                <Box visibleFrom="sm">
                  <Empty>Nothing is waiting for you.</Empty>
                </Box>
              )}
            </>
          );
          return (
            <>
              <Start sessions={all} />
              {all.length > 0 && (
                <TextInput
                  mt="lg"
                  aria-label="Search sessions"
                  placeholder="Search sessions"
                  leftSection={<Search size={16} />}
                  value={words}
                  onChange={(event) => setWords(event.currentTarget.value)}
                />
              )}
              {words.trim() ? <Found words={words.trim()} /> : lists}
            </>
          );
        }}
      </Loaded>
    </Page>
  );
}

/** Looks in titles and chats, the archive too. */
function Found({ words }: { words: string }) {
  const [settled] = useDebouncedValue(words, 250);
  const found = useQuery({
    queryKey: ["sessions", "search", settled],
    queryFn: () => send(api.search.$get({ query: { words: settled } } as never)),
    placeholderData: keepPreviousData,
  });
  return (
    <Loaded query={found}>
      {(sessions) =>
        sessions.length > 0 ? (
          <List title="Found" sessions={sessions} />
        ) : (
          <Empty>No session has “{settled}” in it.</Empty>
        )
      }
    </Loaded>
  );
}

const List = ({ title, sessions }: { title: string; sessions: Session[] }) =>
  sessions.length > 0 && (
    <Section title={title}>
      <Rows>
        {sessions.map((session) => (
          <SessionRow key={session.id} session={session} />
        ))}
      </Rows>
    </Section>
  );

/** Starts a session, with the choices of the last one in the same box. */
function Start({ sessions }: { sessions: Session[] }) {
  const navigate = useNavigate();
  const pouch = usePouch();
  const boxes = useBoxes();
  const accounts = useAccounts();
  const [chosenBox, setBox] = useState<string>();
  const [chosenModel, setModel] = useState<{ account_id: string; model: string }>();
  const [chosenMode, setMode] = useState<Mode>();
  const [chosenFolder, setFolder] = useState<string>();
  const [choosingFolder, setChoosingFolder] = useState(false);
  const [making, setMaking] = useState<string>();

  const names = boxes.data?.map(({ name }) => name) ?? [];
  const box = chosenBox ?? sessions.find((session) => names.includes(session.box))?.box ?? names[0] ?? null;
  const here = sessions.find((session) => session.box === box);
  const last = here ?? sessions[0];
  const mode = chosenMode ?? last?.mode ?? "auto";
  const folder = chosenFolder ?? here?.folder ?? usualFolder;
  const kept = last?.account_id && accounts.data?.some(({ id }) => id === last.account_id);
  const model = chosenModel ?? (kept ? { account_id: last.account_id!, model: last.model } : null);

  if (pouch.data?.url === null)
    return (
      <Empty action={<TextLink to="/settings/pouch">Connect to pouch</TextLink>}>
        Agents work in boxes, which a pouch server makes. Connect to one to start.
      </Empty>
    );
  if (accounts.data?.length === 0)
    return (
      <Empty action={<TextLink to="/settings/accounts">Add an account</TextLink>}>
        Add a Claude or ChatGPT plan, an API key, or a local model to start.
      </Empty>
    );

  return (
    <Stack gap="xs">
      <Composer
        draft="new"
        placeholder="What should be done?"
        box={box}
        mode={mode}
        onMode={setMode}
        tags={
          folder !== usualFolder && (
            <Tag onRemove={() => setFolder(usualFolder)}>
              <Folder size={14} /> In {shortPath(folder)}
            </Tag>
          )
        }
        menu={
          <Menu.Item
            leftSection={<Folder size={16} />}
            onClick={() => setChoosingFolder(true)}
            disabled={!box}
          >
            Work in another folder
          </Menu.Item>
        }
        onSend={async (text, key) => {
          if (!box) throw new Error("Choose a box");
          if (!model) throw new Error("Choose a model");
          const { id } = await send(api.sessions.$post({ json: { text, key, box, folder, mode, ...model } }));
          navigate(`/session/${id}`);
        }}
      >
        <Picker
          quiet
          icon={BoxIcon}
          label="Choose a box"
          choices={names.map((name) => ({ value: name, label: name }))}
          value={box}
          onChange={(name) => {
            setBox(name);
            setFolder(undefined);
            setModel(undefined);
            setMode(undefined);
          }}
          onCreate={{ label: (typed) => `New box called “${typed}”`, run: setMaking }}
          footer={{ label: "New box", run: () => setMaking("") }}
          empty="No boxes yet"
        />
        <ModelPicker box={box} value={model} onChange={setModel} />
      </Composer>
      {boxes.error && (
        <Text size="sm" c="var(--bad)">
          {boxes.error.message}
        </Text>
      )}
      {choosingFolder && box && (
        <ChooseFolder
          box={box}
          folder={folder}
          onClose={() => setChoosingFolder(false)}
          onChoose={setFolder}
        />
      )}
      {making !== undefined && <NewBox name={making} onClose={() => setMaking(undefined)} onMade={setBox} />}
    </Stack>
  );
}
