import { useQueries, useQueryClient } from "@tanstack/react-query";
import { Cpu } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { kinds } from "../../../server/accounts/kinds.ts";
import { SignInDialog } from "../chat/sign-in-dialog.tsx";
import { api, send, useAccounts, useAction } from "../lib/api.ts";
import { Picker } from "./picker.tsx";

export type ModelChoice = { account_id: string; model: string };

/** The models of every account, in one list. Choosing one also chooses whose it is. */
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
    (lists[index]?.data ?? []).map((model) => ({ value: `${id} ${model}`, label: model, group: name })),
  );
  const { value } = props;
  const current = value && `${value.account_id} ${value.model}`;
  // The one in use stays in the list when its account cannot be asked right now.
  const missing = value && !known.some((choice) => choice.value === current);
  const failed = accounts.filter((_, index) => lists[index]?.isError);
  // A plan only says which models it has once it is signed in, and that is done in each box.
  const signIns = failed
    .filter(({ kind }) => props.box && kinds[kind].signIn && kind !== "opencode")
    .map(({ id, name }) => ({ value: `sign-in ${id}`, label: `Sign in, in ${props.box}`, group: name }));
  // OpenCode works without signing in, but has to be in the box before it says what it has.
  const openCode = accounts.flatMap(({ id, name, kind }, index) => {
    if (kind !== "opencode" || !props.box || lists[index]?.isPending) return [];
    return lists[index]?.isError
      ? { value: `set-up ${id}`, label: `Set up, in ${props.box}`, group: name }
      : { value: `sign-in ${id}`, label: `Sign in for more, in ${props.box}`, group: name };
  });
  const queries = useQueryClient();
  const setUp = useAction(
    (id: string) =>
      send(
        api.accounts[":id"].models.$get({
          param: { id },
          query: { box: props.box!, setUp: "yes" },
        } as never),
      ),
    { onSuccess: (models, id) => queries.setQueryData(["models", id, props.box], models) },
  );

  return (
    <>
      <Picker
        quiet={props.quiet ?? true}
        icon={Cpu}
        label={setUp.isPending ? "Setting up" : "Choose a model"}
        disabled={setUp.isPending}
        choices={[
          ...(missing ? [{ value: current!, label: value.model }] : []),
          ...known,
          ...signIns,
          ...openCode,
        ]}
        value={setUp.isPending ? null : current}
        onChange={(choice) => {
          const space = choice.indexOf(" ");
          if (choice.startsWith("sign-in ")) setSigningIn(choice.slice(space + 1));
          else if (choice.startsWith("set-up ")) setUp.mutate(choice.slice(space + 1));
          else props.onChange({ account_id: choice.slice(0, space), model: choice.slice(space + 1) });
        }}
        empty={
          failed.length > 0
            ? `No models from ${failed.map(({ name }) => name).join(", ")}. Check the account.`
            : "No models yet"
        }
        footer={{ label: "Add an account", run: () => navigate("/settings/accounts") }}
      />
      {signingIn && props.box && (
        <SignInDialog account={signingIn} box={props.box} onClose={() => setSigningIn(undefined)} />
      )}
    </>
  );
}
