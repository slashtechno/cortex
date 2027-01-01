import { Box, Menu, Stack, Text, TextInput } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Box as BoxIcon, Folder, Search } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import type { ModelChoice } from "../../../server/sessions/defaults.ts";
import { ChooseFolder, shortPath, usualFolder } from "../box/choose-folder.tsx";
import { NewBox } from "../box/new-box.tsx";
import { Composer, type Mode } from "../components/composer.tsx";
import { ModelPicker } from "../components/model-picker.tsx";
import { Picker } from "../components/picker.tsx";
import { SessionRow } from "../components/session-row.tsx";
import { Tag } from "../components/tag.tsx";
import { Empty, Loaded, Page, Rows, Section, TextLink } from "../components/ui.tsx";
import {
  api,
  type Session,
  send,
  useAccounts,
  useAsksAbout,
  useBoxes,
  usePouch,
  useSessions,
  useStart,
} from "../lib/api.ts";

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
              <Start />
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
          <List title={sessions.length === 50 ? "Found, the newest 50" : "Found"} sessions={sessions} />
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

/** Starts a session, with the defaults of its box until something else is chosen. */
function Start() {
  const navigate = useNavigate();
  const pouch = usePouch();
  const boxes = useBoxes();
  const accounts = useAccounts();
  const [chosenBox, setBox] = useState<string>();
  const [chosenModel, setModel] = useState<ModelChoice>();
  const [chosenMode, setMode] = useState<Mode>();
  const [folder, setFolder] = useState(usualFolder);
  const [choosingFolder, setChoosingFolder] = useState(false);
  const [making, setMaking] = useState<string>();

  const names = boxes.data?.map(({ name }) => name) ?? [];
  const box = chosenBox ?? names[0] ?? null;
  const start = useStart(box);
  const mode = chosenMode ?? start?.mode ?? "auto";
  const model = chosenModel ?? start?.model ?? null;
  const asksAbout = useAsksAbout(model?.account_id);
  const restore = () => {
    setModel(undefined);
    setMode(undefined);
  };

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
        onRestore={chosenModel || chosenMode ? restore : undefined}
        onMode={setMode}
        asksAbout={asksAbout}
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
          if (!start) throw new Error("The defaults of this box are still loading. Try again.");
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
            setFolder(usualFolder);
            restore();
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
