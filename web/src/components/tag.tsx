import { Group, Pill } from "@mantine/core";
import type { ReactNode } from "react";

/** Something that is on for this message, with a way to turn it off. */
export const Tag = (props: { name: string; icon: ReactNode; onRemove: () => void }) => (
  <Pill
    size="lg"
    withRemoveButton
    onRemove={props.onRemove}
    // Mantine leaves the button out for keyboards and screen readers, as Backspace does it in its own fields.
    removeButtonProps={{ "aria-label": `Remove: ${props.name}`, "aria-hidden": false, tabIndex: 0 }}
  >
    <Group component="span" gap={6} wrap="nowrap" fz="xs">
      {props.icon} {props.name}
    </Group>
  </Pill>
);
