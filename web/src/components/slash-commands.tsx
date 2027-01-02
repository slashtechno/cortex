// What the agent offers when a message starts with "/", above the field where it is typed.
import { Combobox, Text, useCombobox } from "@mantine/core";
import { type ReactNode, useEffect } from "react";
import type { SlashCommand } from "../../../server/engines/engine.ts";

export function SlashCommands(props: {
  commands?: SlashCommand[];
  text: string;
  onChoose: (name: string) => void;
  /** The field. */
  children: ReactNode;
}) {
  const { commands = [], text } = props;
  const typed = text.startsWith("/") && !/\s/.test(text) ? text.slice(1).toLowerCase() : null;
  const done = commands.some(({ name }) => name.toLowerCase() === typed);
  const found =
    typed === null || done ? [] : commands.filter(({ name }) => name.toLowerCase().includes(typed));
  const list = useCombobox();
  useEffect(() => {
    if (found.length === 0) return list.closeDropdown();
    list.openDropdown();
    list.selectFirstOption();
  }, [typed, found.length]);

  return (
    <Combobox store={list} position="top-start" shadow="md" onOptionSubmit={props.onChoose}>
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
          {found.map(({ name, description }) => (
            <Combobox.Option key={name} value={name}>
              <Text size="sm">/{name}</Text>
              <Text size="xs" c="dimmed" lineClamp={1}>
                {description}
              </Text>
            </Combobox.Option>
          ))}
        </Combobox.Options>
      </Combobox.Dropdown>
    </Combobox>
  );
}
