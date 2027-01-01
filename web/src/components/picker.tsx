// Every dropdown of the app: a button that opens a list, with search when the list can grow.
import { Button, Combobox, Text, useCombobox } from "@mantine/core";
import { Check, ChevronDown, type LucideIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

export type Choice = { value: string; label: string; group?: string; note?: string };

export function Picker(props: {
  label: string; // for people who cannot see it, and while nothing is chosen
  choices: Choice[];
  value: string | null;
  onChange: (value: string) => void;
  icon?: LucideIcon;
  /** Without a frame, for use inside another control. */
  quiet?: boolean;
  /** Leave out the search only for a list that always stays short. */
  search?: boolean;
  /** Offers what was typed, when nothing in the list matches. */
  onCreate?: { label: (typed: string) => string; run: (typed: string) => void };
  empty?: ReactNode;
  /** Always at the end of the list, such as a way to add to it. */
  footer?: { label: string; run: () => void };
  disabled?: boolean;
  onOpen?: (open: boolean) => void;
}) {
  const { search = true } = props;
  const [typed, setTyped] = useState("");
  const list = useCombobox({
    onDropdownClose: () => {
      list.resetSelectedOption();
      setTyped("");
      props.onOpen?.(false);
    },
    onDropdownOpen: () => {
      props.onOpen?.(true);
      if (search) list.focusSearchInput();
    },
  });
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  const found = props.choices.filter(({ label, group = "", note = "" }) =>
    words.every((word) => `${label} ${group} ${note}`.toLowerCase().includes(word)),
  );
  const chosen = props.choices.find(({ value }) => value === props.value);
  const groups = Map.groupBy(found, ({ group }) => group ?? "");
  const canCreate = props.onCreate && typed.trim() && !found.some(({ label }) => label === typed.trim());

  return (
    <Combobox
      store={list}
      position="bottom-start"
      width={300}
      shadow="md"
      withinPortal
      onOptionSubmit={(value) => {
        list.closeDropdown();
        if (value === "\0create") props.onCreate!.run(typed.trim());
        else if (value === "\0footer") props.footer!.run();
        else props.onChange(value);
      }}
    >
      <Combobox.Target targetType="button">
        <Button
          aria-label={chosen ? `${props.label}: ${chosen.label}` : props.label}
          variant={props.quiet ? "subtle" : "default"}
          color="gray"
          px={props.quiet ? 8 : "sm"}
          c={props.quiet || !chosen ? "dimmed" : undefined}
          leftSection={props.icon && <props.icon size={16} />}
          rightSection={<ChevronDown size={14} />}
          onClick={() => list.toggleDropdown()}
          disabled={props.disabled}
          maw="100%"
        >
          <Text inherit truncate lh="sm">
            {chosen?.label ?? props.value ?? props.label}
          </Text>
        </Button>
      </Combobox.Target>
      <Combobox.Dropdown>
        {search && (
          <Combobox.Search
            value={typed}
            onChange={(event) => {
              setTyped(event.currentTarget.value);
              list.updateSelectedOptionIndex("active");
              list.selectFirstOption();
            }}
            placeholder="Search"
            aria-label={`Search: ${props.label}`}
          />
        )}
        <Combobox.Options mah={280} style={{ overflowY: "auto" }}>
          {[...groups].map(([group, choices]) => {
            const options = choices.map(({ value, label, note }) => (
              <Combobox.Option key={value} value={value} active={value === props.value}>
                <Text size="sm" style={{ overflowWrap: "anywhere" }}>
                  {label}
                  {value === props.value && <Check size={14} style={{ marginLeft: 6, verticalAlign: -2 }} />}
                </Text>
                {note && (
                  <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
                    {note}
                  </Text>
                )}
              </Combobox.Option>
            ));
            return group ? (
              <Combobox.Group key={group} label={group}>
                {options}
              </Combobox.Group>
            ) : (
              options
            );
          })}
          {canCreate && (
            <Combobox.Option value={"\0create"}>{props.onCreate!.label(typed.trim())}</Combobox.Option>
          )}
          {found.length === 0 && !canCreate && (
            <Combobox.Empty>{props.empty ?? "Nothing found"}</Combobox.Empty>
          )}
        </Combobox.Options>
        {props.footer && (
          <Combobox.Footer>
            <Combobox.Option value={"\0footer"}>{props.footer.label}</Combobox.Option>
          </Combobox.Footer>
        )}
      </Combobox.Dropdown>
    </Combobox>
  );
}
