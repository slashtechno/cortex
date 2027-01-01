// A choice between a few things that are all in sight. For more than five, or longer names, use Picker.
import { Group, SegmentedControl, Text } from "@mantine/core";
import { RotateCcw } from "lucide-react";
import type { ReactNode } from "react";
import { IconButton } from "./ui.tsx";

type Props<Value extends string> = {
  label: string; // read out, and shown by ChooseRow
  /** What each value is called, in this order. */
  choices: { [value in Value]?: string };
  value: Value;
  onChange: (value: Value) => void;
  small?: boolean;
};

export const Choose = <Value extends string>(props: Props<Value>) => (
  <SegmentedControl
    aria-label={props.label}
    size={props.small ? "xs" : "sm"}
    fullWidth={!props.small}
    value={props.value}
    onChange={(value) => props.onChange(value as Value)}
    data={Object.entries<string | undefined>(props.choices).map(([value, label]) => ({ value, label }))}
  />
);

/** One setting of a list, with a button that puts it back. Leave out onRestore when it is as usual. */
export const SettingRow = (props: {
  label: string;
  about?: string;
  restore: string;
  onRestore?: () => void;
  children: ReactNode;
}) => (
  <Group justify="space-between" wrap="nowrap" gap="xs">
    <div style={{ minWidth: 0 }}>
      <Text size="sm">{props.label}</Text>
      {props.about && (
        <Text size="xs" c="dimmed">
          {props.about}
        </Text>
      )}
    </div>
    <Group wrap="nowrap" gap={4} maw="65%" style={{ flexShrink: 0 }}>
      {props.onRestore && <IconButton icon={RotateCcw} label={props.restore} onClick={props.onRestore} />}
      {props.children}
    </Group>
  </Group>
);

/** The same for a choice between a few things. */
export const ChooseRow = <Value extends string>(props: Props<Value> & { usual: Value; about?: string }) => (
  <SettingRow
    label={props.label}
    about={props.about}
    restore={`Back to ${props.choices[props.usual]}, the default`}
    onRestore={props.value === props.usual ? undefined : () => props.onChange(props.usual)}
  >
    <Choose {...props} small />
  </SettingRow>
);
