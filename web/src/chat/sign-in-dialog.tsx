import { Button, Group, Modal, Stack, Text, TextInput } from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Terminal } from "../box/terminal.tsx";
import { Loaded, Problem } from "../components/ui.tsx";
import { api, send, useAccounts, useAction } from "../lib/api.ts";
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
  const queries = useQueryClient();
  const used = useAccounts().data?.find(({ id }) => id === account);
  const { kind, name = "" } = used ?? {};
  const nothing = kind === "agent" && !used?.install && !used?.sign_in;
  const [address, setAddress] = useState("");
  const command = useQuery({
    queryKey: ["sign-in", account, box],
    queryFn: () => send(api.accounts[":id"]["sign-in"][":box"].$get({ param: { id: account, box } })),
  });
  const pass = useAction(
    () => send(api.boxes[":box"].callback.$post({ param: { box }, json: { address } })),
    {
      onSuccess: () => setAddress(""),
      shown: true,
    },
  );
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
        {kind === "chatgpt" && (
          <Group align="flex-end" gap="xs">
            <TextInput
              flex={1}
              label="After you sign in, your browser goes to a page that does not load. Paste the address of that page here:"
              placeholder="http://localhost:1455/…"
              value={address}
              onChange={(event) => setAddress(event.currentTarget.value)}
            />
            <Button onClick={() => pass.mutate()} loading={pass.isPending} disabled={!address}>
              Continue
            </Button>
          </Group>
        )}
        <Problem error={pass.error} />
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
