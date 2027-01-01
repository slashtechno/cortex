import { Menu, Stack, TextInput } from "@mantine/core";
import { useDebouncedValue, useInputState } from "@mantine/hooks";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Box as BoxIcon, Folder, Search } from "lucide-react";
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import type { ModelChoice } from "../../../server/sessions/defaults.ts";
import { ChooseFolder, shortPath, usualFolder } from "../box/choose-folder.tsx";
import { NewBox } from "../box/new-box.tsx";
import { Composer } from "../components/composer.tsx";
import { type Mode, ModePicker } from "../components/mode-picker.tsx";
import { ModelPicker } from "../components/model-picker.tsx";
import { Picker } from "../components/picker.tsx";
import { stateOf } from "../components/session-dot.tsx";
import { SessionRow } from "../components/session-row.tsx";
import { Tag } from "../components/tag.tsx";
import { Empty, Loaded, Page, Problem, Rows, Section, TextLink } from "../components/ui.tsx";
import {
  api,
  type Session,
  send,
  useAccounts,
  useBoxes,
  usePouch,
  useSessions,
  useStart,
} from "../lib/api.ts";

export function HomePage() {
  const sessions = useSessions();
  const [words, setWords] = useInputState("");
  return (
    <Page title="Home">
      <Loaded query={sessions}>
        {(all) => {
          const open = all.filter(({ archived }) => !archived);
          const needs = open.filter((session) => stateOf(session).kind === "needs");
          const working = open.filter((session) => stateOf(session).kind === "busy");
          const fresh = open.filter(
            (session) => !session.seen && !needs.includes(session) && !working.includes(session),
          );
          const lists = (
            <>
              <List title="Needs you" sessions={needs} />
              <List title="New results" sessions={fresh} />
              <List title="Working" sessions={working} />
              {needs.length + fresh.length + working.length === 0 && open.length > 0 && (
                <Empty>Nothing is waiting for you.</Empty>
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
                  onChange={setWords}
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

type Choice = { box: string | null; folder: string; model?: ModelChoice; mode?: Mode };

/** Starts a session, with the defaults of its box until something else is chosen. The address names the box. */
function Start() {
  const navigate = useNavigate();
  const pouch = usePouch();
  const boxes = useBoxes();
  const accounts = useAccounts();
  const [search, setSearch] = useSearchParams();
  const setBox = (box: string) => setSearch({ box }, { replace: true });
  const [last, setLast] = useState<Choice>();
  const [choosingFolder, setChoosingFolder] = useState(false);
  const [making, setMaking] = useState<string>();

  const names = boxes.data?.map(({ name }) => name) ?? [];
  const box = search.get("box") ?? names[0] ?? null;
  const choice = last?.box === box ? last : { box, folder: usualFolder }; // made for another box, it does not count
  const choose = (change: Partial<Choice>) => setLast({ ...choice, ...change });
  const { folder } = choice;
  const start = useStart(box);
  const mode = choice.mode ?? start?.mode ?? "auto";
  const model = choice.model ?? start?.model ?? null;
  const restore = () => choose({ model: undefined, mode: undefined });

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
        onRestore={choice.model || choice.mode ? restore : undefined}
        tags={
          folder !== usualFolder && (
            <Tag
              icon={<Folder size={14} />}
              name={`In ${shortPath(folder)}`}
              onRemove={() => choose({ folder: usualFolder })}
            />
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
          onChange={setBox}
          onCreate={{ label: (typed) => `New box called “${typed}”`, run: setMaking }}
          footer={{ label: "New box", run: () => setMaking("") }}
          empty="No boxes yet"
        />
        <ModePicker account={model?.account_id} value={mode} onChange={(mode) => choose({ mode })} />
        <ModelPicker box={box} value={model} onChange={(model) => choose({ model })} />
      </Composer>
      <Problem error={boxes.error} onRetry={boxes.refetch} />
      {choosingFolder && box && (
        <ChooseFolder
          box={box}
          folder={folder}
          onClose={() => setChoosingFolder(false)}
          onChoose={(folder) => choose({ folder })}
        />
      )}
      {making !== undefined && <NewBox name={making} onClose={() => setMaking(undefined)} onMade={setBox} />}
    </Stack>
  );
}
