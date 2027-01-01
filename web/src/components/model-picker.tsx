import { useQueries } from "@tanstack/react-query";
import { Cpu, ListChecks } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { kinds } from "../../../server/accounts/kinds.ts";
import type { ModelChoice } from "../../../server/sessions/defaults.ts";
import { SignInDialog } from "../chat/sign-in-dialog.tsx";
import { api, send, useAccounts } from "../lib/api.ts";
import { Picker } from "./picker.tsx";

/** The models of every account, in one list. Choosing one also chooses whose it is. An agent's own modes stand beside it. */
export function ModelPicker(props: {
  box: string | null;
  value: ModelChoice | null;
  onChange: (choice: ModelChoice) => void;
  quiet?: boolean;
}) {
  const navigate = useNavigate();
  const [signingIn, setSigningIn] = useState<string>();
  const [open, setOpen] = useState(false);
  const accounts = useAccounts().data ?? [];
  const lists = useQueries({
    queries: accounts.map(({ id, kind }) => ({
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
      // Asking in a box starts it, and the agent too, so only when the user wants to see the list.
      enabled: open || !kinds[kind].inBox,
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
  // A plan only says which models it has once it is signed in, and that is done in each box.
  const failed = accounts.flatMap(({ id, name, kind }, index) => {
    const note = lists[index]?.error?.message;
    if (!note || (kinds[kind].inBox && !props.box)) return [];
    return kinds[kind].inBox
      ? { value: `sign-in ${id}`, label: `Set up, in ${props.box}`, group: name, note }
      : { value: `check ${id}`, label: "Check this account", group: name, note };
  });
  const offer = (account: string) => lists[accounts.findIndex(({ id }) => id === account)]?.data;
  const modes = (value && offer(value.account_id)?.modes) ?? [];
  const mode = value?.agent_mode;
  const modeChoices = modes.map(({ value, name }) => ({ value, label: name }));
  if (mode && !modes.some(({ value }) => value === mode)) modeChoices.push({ value: mode, label: mode });

  return (
    <>
      <Picker
        quiet={props.quiet ?? true}
        icon={Cpu}
        label="Choose a model"
        choices={[...(missing ? [{ value: current!, label: value.model }] : []), ...known, ...failed]}
        onOpen={setOpen}
        value={current}
        onChange={(choice) => {
          const space = choice.indexOf(" ");
          if (choice.startsWith("sign-in ")) setSigningIn(choice.slice(space + 1));
          else if (choice.startsWith("check ")) navigate("/settings/accounts");
          else {
            const account_id = choice.slice(0, space);
            const agent_mode = offer(account_id)?.usualMode ?? null;
            props.onChange({ account_id, model: choice.slice(space + 1), agent_mode });
          }
        }}
        empty={lists.some(({ isFetching }) => isFetching) ? "Loading…" : "No models yet"}
        footer={{ label: "Add an account", run: () => navigate("/settings/accounts") }}
      />
      {value && modeChoices.length > 0 && (
        <Picker
          quiet={props.quiet ?? true}
          icon={ListChecks}
          label="Choose the agent's mode"
          choices={modeChoices}
          value={mode ?? offer(value.account_id)?.usualMode ?? null}
          onOpen={setOpen}
          onChange={(agent_mode) => props.onChange({ ...value, agent_mode })}
        />
      )}
      {signingIn && props.box && (
        <SignInDialog account={signingIn} box={props.box} onClose={() => setSigningIn(undefined)} />
      )}
    </>
  );
}
