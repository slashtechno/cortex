// A choice between a few things that are all in sight. For more than five, or longer names, use Picker.
import { Group, SegmentedControl, Text } from "@mantine/core";
import { RotateCcw } from "lucide-react";
import { IconButton } from "./ui.tsx";

type Props<Value extends string> = {
  label: string; // read out, and shown by ChooseRow
  /** What each value is called, in this order. */
  choices: { [value in Value]?: string };
  value: Value;
  onChange: (value: Value) => void;
  small?: boolean;
  disabled?: boolean;
};

export const Choose = <Value extends string>(props: Props<Value>) => (
  <SegmentedControl
    aria-label={props.label}
    size={props.small ? "xs" : "sm"}
    fullWidth={!props.small}
    value={props.value}
    onChange={(value) => props.onChange(value as Value)}
    disabled={props.disabled}
    data={Object.entries<string | undefined>(props.choices).map(([value, label]) => ({ value, label }))}
  />
);

/** One of a list of choices. When it is not as usual, a button puts it back. */
export const ChooseRow = <Value extends string>(props: Props<Value> & { usual: Value }) => (
  <Group justify="space-between" wrap="nowrap" gap="xs">
    <Text size="sm" truncate>
      {props.label}
    </Text>
    <Group wrap="nowrap" gap={4}>
      {props.value !== props.usual && (
        <IconButton
          icon={RotateCcw}
          label={`Back to ${props.choices[props.usual]}, the default`}
          onClick={() => props.onChange(props.usual)}
        />
      )}
      <Choose {...props} small />
    </Group>
  </Group>
);
