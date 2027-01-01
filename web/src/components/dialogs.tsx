import { Button, Group, Modal, Stack, Text, TextInput } from "@mantine/core";
import { modals } from "@mantine/modals";
import { type ReactNode, useState } from "react";
import { useAction } from "../lib/api.ts";
import { Problem } from "./ui.tsx";

/** Asks before something that cannot be undone. The button says what it does. */
export const confirm = (title: string, about: string, button: string, action: () => unknown) =>
  modals.openConfirmModal({
    title,
    children: <Text size="sm">{about}</Text>,
    labels: { confirm: button, cancel: "Cancel" },
    confirmProps: { color: "red", variant: "filled" },
    onConfirm: action,
  });

/** A form in a dialog. What was typed is only lost with Cancel or the cross, not when saving fails. */
export function FormDialog(props: {
  title: string;
  button: string;
  onSubmit: () => Promise<unknown>;
  onClose: () => void;
  disabled?: boolean;
  size?: string;
  children: ReactNode;
}) {
  const submit = useAction(props.onSubmit, { onSuccess: props.onClose, shown: true });
  const [changed, setChanged] = useState(false);
  return (
    <Modal
      opened
      onClose={props.onClose}
      title={props.title}
      size={props.size}
      closeOnClickOutside={false}
      closeOnEscape={!changed}
    >
      <form
        onChange={() => {
          setChanged(true);
          if (submit.isError) submit.reset(); // it was about what stood there before
        }}
        onSubmit={(event) => {
          event.preventDefault();
          submit.mutate();
        }}
      >
        <Stack>
          {props.children}
          <Problem error={submit.error} />
          <Group justify="flex-end" gap="xs">
            <Button onClick={props.onClose}>Cancel</Button>
            <Button type="submit" variant="filled" loading={submit.isPending} disabled={props.disabled}>
              {props.button}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

/** Asks for one line of text, such as a new name. */
export function AskText(props: {
  title: string;
  label: string;
  button: string;
  initial?: string;
  onSubmit: (text: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const [text, setText] = useState(props.initial ?? "");
  return (
    <FormDialog
      title={props.title}
      button={props.button}
      onClose={props.onClose}
      disabled={!text.trim()}
      onSubmit={() => props.onSubmit(text.trim())}
    >
      <TextInput
        label={props.label}
        value={text}
        onChange={(event) => setText(event.currentTarget.value)}
        data-autofocus
      />
    </FormDialog>
  );
}
