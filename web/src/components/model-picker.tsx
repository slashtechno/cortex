import { useQueries } from "@tanstack/react-query";
import { Cpu, ListChecks } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { kinds } from "../../../server/accounts/kinds.ts";
import type { ModelChoice } from "../../../server/sessions/defaults.ts";
import { SignInDialog } from "../chat/sign-in-dialog.tsx";
import { api, send, useAccounts } from "../lib/api.ts";
import { Picker } from "./picker.tsx";

const usual = "usual";

/** The models of every account, in one list. Choosing one also chooses whose it is. An agent's own modes stand beside it. */
export function ModelPicker(props: {
  box: string | null;
  value: ModelChoice | null;
  onChange: (choice: ModelChoice) => void;
  quiet?: boolean;
}) {
  const navigate = useNavigate();
  const [signingIn, setSigningIn] = useState<string>();
  const accounts = useAccounts().data ?? [];
  const lists = useQueries({
    queries: accounts.map(({ id }) => ({
      queryKey: ["models", id, props.box],
      queryFn: () =>
        send(
          api.accounts[":id"].models.$get({
            param: { id },
            query: props.box ? { box: props.box } : {},
          } as never),
        ),
      staleTime: 10 * 60_000,
      retry: false,
    })),
  });
  const known = accounts.flatMap(({ id, name }, index) =>
    (lists[index]?.data?.models ?? []).map((model) => ({
      value: `${id} ${model}`,
      label: model,
      group: name,
    })),
  );
  const { value } = props;
  const current = value && `${value.account_id} ${value.model}`;
  // The one in use stays in the list when its account cannot be asked right now.
  const missing = value && !known.some((choice) => choice.value === current);
  const failed = accounts.filter((_, index) => lists[index]?.isError);
  // A plan only says which models it has once it is signed in, and that is done in each box.
  const signIns = accounts
    .filter(({ kind }, index) => props.box && kinds[kind].inBox && lists[index]?.isError)
    .map(({ id, name }) => ({ value: `sign-in ${id}`, label: `Set up, in ${props.box}`, group: name }));
  const modes = lists[accounts.findIndex(({ id }) => id === value?.account_id)]?.data?.modes ?? [];

  return (
    <>
      <Picker
        quiet={props.quiet ?? true}
        icon={Cpu}
        label="Choose a model"
        choices={[...(missing ? [{ value: current!, label: value.model }] : []), ...known, ...signIns]}
        value={current}
        onChange={(choice) => {
          const space = choice.indexOf(" ");
          if (choice.startsWith("sign-in ")) setSigningIn(choice.slice(space + 1));
          else
            props.onChange({
              account_id: choice.slice(0, space),
              model: choice.slice(space + 1),
              agent_mode: null,
            });
        }}
        empty={
          failed.length > 0
            ? `No models from ${failed.map(({ name }) => name).join(", ")}. Check the account.`
            : "No models yet"
        }
        footer={{ label: "Add an account", run: () => navigate("/settings/accounts") }}
      />
      {value && modes.length > 0 && (
        <Picker
          quiet={props.quiet ?? true}
          icon={ListChecks}
          label="Choose the agent's mode"
          choices={[
            { value: usual, label: "Usual mode" },
            ...modes.map(({ value, name }) => ({ value, label: name })),
          ]}
          value={value.agent_mode ?? usual}
          onChange={(mode) => props.onChange({ ...value, agent_mode: mode === usual ? null : mode })}
        />
      )}
      {signingIn && props.box && (
        <SignInDialog account={signingIn} box={props.box} onClose={() => setSigningIn(undefined)} />
      )}
    </>
  );
}
