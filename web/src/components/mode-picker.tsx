import { ShieldCheck, ShieldQuestion } from "lucide-react";
import type { Session } from "../../../server/sessions/store.ts";
import { useAccounts } from "../lib/api.ts";
import { Picker } from "./picker.tsx";

export type Mode = Session["mode"];

export const modeNames = { auto: "Auto", ask: "Ask" };

/** When an agent asks the user first. One that the user added decides that by itself for what it does in the box. */
export function ModePicker(props: {
  account: string | null | undefined;
  value: Mode;
  onChange: (mode: Mode) => void;
  quiet?: boolean;
}) {
  const kind = useAccounts().data?.find(({ id }) => id === props.account)?.kind;
  const notes =
    kind === "agent"
      ? {
          auto: "The agent decides when to ask in its box",
          ask: "Also asks before every change outside the box",
        }
      : { auto: "A model checks each command, and asks you when in doubt", ask: "Asks before every change" };
  return (
    <Picker
      quiet={props.quiet ?? true}
      search={false}
      icon={props.value === "auto" ? ShieldCheck : ShieldQuestion}
      label="Approvals"
      choices={(["auto", "ask"] as const).map((mode) => ({
        value: mode,
        label: modeNames[mode],
        note: notes[mode],
      }))}
      value={props.value}
      onChange={(mode) => props.onChange(mode as Mode)}
    />
  );
}
