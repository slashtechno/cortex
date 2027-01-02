// Finds sessions by words in their titles and chats: on Home, and from any page with Cmd+K or Ctrl+K.
import { Combobox, Group, Modal, Text, TextInput, useCombobox } from "@mantine/core";
import { useDebouncedValue, useDisclosure, useHotkeys, useInputState } from "@mantine/hooks";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useEffect } from "react";
import { useNavigate } from "react-router";
import { api, type Session, send, useSessions } from "../lib/api.ts";
import { SessionDot } from "./session-dot.tsx";
import { Problem } from "./ui.tsx";

/** Looks in the archive too. The words are the ones it has looked for, a moment after they were typed. */
export function useFound(words: string) {
  const [settled] = useDebouncedValue(words.trim(), 250);
  const found = useQuery({
    queryKey: ["sessions", "search", settled],
    queryFn: () => send(api.search.$get({ query: { words: settled } } as never)),
    placeholderData: keepPreviousData,
    enabled: settled !== "",
  });
  return { words: settled, found };
}

/** Opens over any page. Before something is typed it lists the newest. */
export function SessionSearch() {
  const [opened, { toggle, close }] = useDisclosure();
  useHotkeys([["mod+K", toggle]], []); // also while typing in a field
  return (
    <Modal opened={opened} onClose={close} withCloseButton={false} centered={false} padding="xs">
      <Results onDone={close} />
    </Modal>
  );
}

function Results({ onDone }: { onDone: () => void }) {
  const navigate = useNavigate();
  const list = useCombobox({ opened: true });
  const [typed, setTyped] = useInputState("");
  const { words, found } = useFound(typed);
  const newest = useSessions().data?.filter(({ archived }) => !archived);
  const sessions: Session[] = (typed.trim() ? found.data : newest)?.slice(0, 20) ?? [];
  const current = !typed.trim() || (words === typed.trim() && !found.isPlaceholderData);
  const shown = sessions.map(({ id }) => id).join();
  useEffect(() => {
    if (current) list.selectFirstOption();
    else list.resetSelectedOption(); // Enter must not open what was found for other words
  }, [shown, current]);
  return (
    <Combobox
      store={list}
      onOptionSubmit={(id) => {
        onDone();
        navigate(`/session/${id}`);
      }}
    >
      <Combobox.EventsTarget>
        <TextInput
          data-autofocus
          placeholder="Search sessions"
          aria-label="Search sessions"
          leftSection={<Search size={16} />}
          value={typed}
          onChange={setTyped}
        />
      </Combobox.EventsTarget>
      <Combobox.Options mt="xs" mah="50vh" style={{ overflowY: "auto" }}>
        {sessions.map((session) => (
          <Combobox.Option key={session.id} value={session.id}>
            <Group gap="sm" wrap="nowrap">
              <SessionDot session={session} />
              <Text size="sm" truncate flex={1}>
                {session.title}
              </Text>
              <Text size="xs" c="dimmed">
                {session.box}
              </Text>
            </Group>
          </Combobox.Option>
        ))}
        {typed.trim() && found.data?.length === 0 && (
          <Combobox.Empty>No session has “{words}” in it.</Combobox.Empty>
        )}
      </Combobox.Options>
      <Problem error={found.error} />
    </Combobox>
  );
}
