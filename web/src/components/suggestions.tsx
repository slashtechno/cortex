// A list above a field for text: what the agent offers after "/", or files after "@".
import { Combobox, Text, useCombobox } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect } from "react";
import type { SlashCommand } from "../../../server/engines/engine.ts";
import { api, send } from "../lib/api.ts";

type Props = {
  commands?: SlashCommand[];
  /** Where to look for files. */
  box: string | null;
  folder: string;
  text: string;
  onChange: (text: string) => void;
  /** The field. */
  children: ReactNode;
};

/** What could stand in place of the last word, each with the whole text it would make. */
function useSuggestions({ commands = [], box, folder, text }: Props) {
  const word = text.split(/\s/).at(-1)!;
  const start = text.length - word.length;
  const path = word.startsWith("@") ? word.slice(1) : "";
  const [settled] = useDebouncedValue(path, 200);
  const files = useQuery({
    queryKey: ["boxes", box, "find", folder, settled],
    queryFn: () =>
      send(api.boxes[":box"].find.$get({ param: { box: box! }, query: { folder, words: settled } } as never)),
    enabled: box !== null && settled !== "",
    retry: false,
  });
  const found = (path === settled && files.data) || [];
  if (path && found.includes(path)) return []; // so that Enter sends it
  if (path) return found.map((file) => ({ label: file, note: "", text: `${text.slice(0, start)}@${file} ` }));
  if (start > 0 || !word.startsWith("/")) return [];
  const name = word.slice(1).toLowerCase();
  if (commands.some((command) => command.name.toLowerCase() === name)) return []; // so that Enter sends it
  return commands
    .filter((command) => command.name.toLowerCase().includes(name))
    .map(({ name, description }) => ({ label: `/${name}`, note: description, text: `/${name} ` }));
}

export function Suggestions(props: Props) {
  const found = useSuggestions(props);
  const list = useCombobox();
  const { text } = props;
  useEffect(() => {
    if (found.length === 0) return list.closeDropdown();
    list.openDropdown();
    list.selectFirstOption();
  }, [text, found.length]);

  return (
    <Combobox store={list} position="top-start" shadow="md" onOptionSubmit={props.onChange}>
      {/* The list handles its keys first, so that Enter chooses and does not send. */}
      <div
        onKeyDownCapture={(event) => {
          if (event.key !== "Enter" || !list.dropdownOpened || list.getSelectedOptionIndex() < 0) return;
          event.preventDefault();
          list.clickSelectedOption();
        }}
      >
        <Combobox.Target withKeyboardNavigation>{props.children}</Combobox.Target>
      </div>
      <Combobox.Dropdown>
        <Combobox.Options mah={240} style={{ overflowY: "auto" }}>
          {found.map(({ label, note, text }) => (
            <Combobox.Option key={label} value={text}>
              <Text size="sm" style={{ overflowWrap: "anywhere" }}>
                {label}
              </Text>
              {note && (
                <Text size="xs" c="dimmed" lineClamp={1}>
                  {note}
                </Text>
              )}
            </Combobox.Option>
          ))}
        </Combobox.Options>
      </Combobox.Dropdown>
    </Combobox>
  );
}
