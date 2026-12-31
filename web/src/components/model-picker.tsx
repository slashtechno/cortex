import { useQueries } from "@tanstack/react-query";
import { Cpu } from "lucide-react";
import { useNavigate } from "react-router";
import { api, send, useAccounts } from "../lib/api.ts";
import { Picker } from "./picker.tsx";

export type ModelChoice = { account_id: string; model: string };

/** The models of every account, in one list. Choosing one also chooses whose it is. */
export function ModelPicker(props: {
  box: string | null;
  value: ModelChoice | null;
  onChange: (choice: ModelChoice) => void;
}) {
  const navigate = useNavigate();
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
  const failed = accounts.filter((_, index) => lists[index]?.isError).map(({ name }) => name);

  return (
    <Picker
      quiet
      icon={Cpu}
      label="Choose a model"
      choices={missing ? [{ value: current!, label: value.model }, ...known] : known}
      value={current}
      onChange={(choice) => {
        const space = choice.indexOf(" ");
        props.onChange({ account_id: choice.slice(0, space), model: choice.slice(space + 1) });
      }}
      empty={failed.length > 0 ? `No models from ${failed.join(", ")}. Check the account.` : "No models yet"}
      footer={{ label: "Add an account", run: () => navigate("/settings/models") }}
    />
  );
}
