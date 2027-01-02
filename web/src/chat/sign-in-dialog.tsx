import { Button, Group, Modal, Stack, Text } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { commandsOf } from "../../../server/accounts/kinds.ts";
import { Terminal } from "../box/terminal.tsx";
import { Loaded } from "../components/ui.tsx";
import { api, queries, send, useAccounts } from "../lib/api.ts";
import classes from "./chat.module.css";

/** Gets an account ready with the agent's own sign-in, in the box. Cortex never sees it. */
export function SignInDialog({
  account,
  box,
  onClose,
  onDone,
}: {
  account: string;
  box: string;
  onClose: () => void;
  onDone?: () => void;
}) {
  const used = useAccounts().data?.find(({ id }) => id === account);
  const { kind, name = "" } = used ?? {};
  const commands = used && kind === "agent" ? commandsOf(used) : undefined;
  const nothing = commands && !commands.install && !commands.sign_in;
  const command = useQuery({
    queryKey: ["sign-in", account, box],
    queryFn: () => send(api.accounts[":id"]["sign-in"][":box"].$get({ param: { id: account, box } })),
  });
  const close = () => {
    queries.invalidateQueries({ queryKey: ["models", account] });
    onClose();
  };
  return (
    <Modal
      opened
      onClose={close}
      title={`Set up ${name}, in ${box}`}
      size="xl"
      // Closing ends what runs in the terminal, and Escape is a key that programs there use.
      closeOnClickOutside={false}
      closeOnEscape={false}
    >
      <Stack>
        {nothing && (
          <Text size="sm">
            This account has no install command. Install the agent here yourself, or add the command in
            Settings, Accounts.
          </Text>
        )}
        <Text size="sm" hidden={nothing}>
          {kind === "agent" &&
            "This installs it, then signs in. If you need no sign-in, press Done once it is installed. "}
          Press Enter in the terminal,{" "}
          {kind === "agent" ? "and follow what it says." : "open the address it shows, and sign in there."}
          {kind === "claude" && " Then paste the code you get back into the terminal."}
        </Text>
        <div className={classes.signInTerminal}>
          <Loaded query={command}>
            {({ command }) => <Terminal box={box} first={command} onEnd={close} />}
          </Loaded>
        </div>
        <Group justify="flex-end">
          <Button
            variant="filled"
            onClick={() => {
              close();
              onDone?.();
            }}
          >
            Done
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
