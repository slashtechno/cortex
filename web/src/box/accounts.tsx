import { Button, Group } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { commandsOf, kinds } from "../../../server/accounts/kinds.ts";
import { SignInDialog } from "../chat/sign-in-dialog.tsx";
import { confirm } from "../components/dialogs.tsx";
import { Empty, Loaded, Row, Rows, Section } from "../components/ui.tsx";
import { type Account, api, modelsOf, queries, send, useAccounts, useAction } from "../lib/api.ts";
import classes from "./box.module.css";

/** The accounts that are signed in to in each box, and whether they are in this one. */
export function BoxAccounts({ box }: { box: string }) {
  const accounts = useAccounts();
  return (
    <div className={classes.padded}>
      <Section title="Accounts" about="Plans and agents that you set up in each box.">
        <Loaded query={accounts}>
          {(all) => {
            const list = all.filter(({ kind }) => kinds[kind].inBox);
            if (list.length === 0) return <Empty>None need it. API keys work in every box.</Empty>;
            return (
              <Rows>
                {list.map((account) => (
                  <BoxAccount key={account.id} box={box} account={account} />
                ))}
              </Rows>
            );
          }}
        </Loaded>
      </Section>
    </div>
  );
}

function BoxAccount({ box, account }: { box: string; account: Account }) {
  const { id, name, kind } = account;
  const canSignOut = kind === "claude" || Boolean(commandsOf(account).sign_out);
  const [settingUp, setSettingUp] = useState(false);
  // Only an account that is ready says which models it has.
  const models = useQuery({ ...modelsOf(id, box), staleTime: 0 });
  const signOut = useAction(
    () => send(api.accounts[":id"]["sign-out"][":box"].$post({ param: { id, box } })),
    { onSuccess: () => queries.resetQueries({ queryKey: ["models", id] }) },
  );
  return (
    <>
      <Row
        title={name}
        about={
          models.isFetching
            ? "Looking…"
            : models.isSuccess
              ? kind === "agent"
                ? "Ready"
                : "Signed in"
              : models.error?.message
        }
        right={
          <Group gap="xs">
            {models.isSuccess && canSignOut && (
              <Button
                loading={signOut.isPending}
                onClick={() =>
                  confirm(
                    `Sign out of ${name} in ${box}?`,
                    "Sessions here that use it stop until you set it up again. Other boxes stay signed in.",
                    "Sign out",
                    () => signOut.mutate(),
                  )
                }
              >
                Sign out
              </Button>
            )}
            <Button variant={models.isError ? "filled" : "default"} onClick={() => setSettingUp(true)}>
              {models.isSuccess ? "Set up again" : "Set up"}
            </Button>
          </Group>
        }
      />
      {settingUp && <SignInDialog account={id} box={box} onClose={() => setSettingUp(false)} />}
    </>
  );
}
