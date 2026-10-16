import { SegmentedControl, type SegmentOption } from "../../components/SegmentedControl.tsx";
import { Pill } from "../../components/Pill.tsx";

export type Policy = "allow" | "ask" | "deny";

/** What each connection policy does. */
export const POLICY_HINT: Record<Policy, string> = {
  allow: "Runs without asking.",
  ask: "Follows the chat's approval mode: Strict asks every time, Auto lets the decision model decide.",
  deny: "Turned off. The agent cannot call it.",
};

const OPTIONS: SegmentOption<Policy>[] = [
  { value: "allow", label: "Allow", hint: POLICY_HINT.allow },
  { value: "ask", label: "Ask", hint: POLICY_HINT.ask },
  { value: "deny", label: "Deny", hint: POLICY_HINT.deny },
];

/** Allow, Ask, Deny and Default; null is Default, which clears the setting. */
export function PolicyControl({
  value,
  onChange,
  label,
  defaultHint,
  disabled,
}: {
  value: Policy | null;
  onChange: (next: Policy | null) => void;
  label: string;
  /** What Default means here. */
  defaultHint: string;
  disabled?: boolean;
}) {
  const options: SegmentOption<Policy | "default">[] = [{ value: "default", label: "Default", hint: defaultHint }, ...OPTIONS];
  return (
    <SegmentedControl
      compact
      label={label}
      disabled={disabled}
      options={options}
      value={value ?? "default"}
      onChange={(v) => onChange(v === "default" ? null : v)}
    />
  );
}

export const SERVICE_DEFAULT_HINT = "Each tool follows what it declares: a read-only tool is Allow, any other is Ask.";
export const TOOL_DEFAULT_HINT = "Follows the service's setting.";

const DOT: Record<Policy, string> = { allow: "bg-success", ask: "bg-warning", deny: "bg-destructive" };
const NAME: Record<Policy, string> = { allow: "Allow", ask: "Ask", deny: "Denied" };

/** The policy that applies to a tool now. */
export function PolicyPill({ policy }: { policy: Policy }) {
  return (
    <Pill dot={DOT[policy]} title={POLICY_HINT[policy]}>
      {NAME[policy]}
    </Pill>
  );
}
