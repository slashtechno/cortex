import { SegmentedControl, type SegmentOption } from "../../components/SegmentedControl.tsx";
import { Pill } from "../../components/Pill.tsx";

export type Policy = "auto" | "ask" | "deny";

/** What each connection policy does. */
export const POLICY_HINT: Record<Policy, string> = {
  auto: "Runs without asking.",
  ask: "Follows the chat's approval mode: Strict asks every time, Auto lets the decision model decide.",
  deny: "Turned off. The agent cannot call it.",
};

const OPTIONS: SegmentOption<Policy>[] = [
  { value: "auto", label: "Auto", hint: POLICY_HINT.auto },
  { value: "ask", label: "Ask", hint: POLICY_HINT.ask },
  { value: "deny", label: "Deny", hint: POLICY_HINT.deny },
];

const TOOL_OPTIONS: SegmentOption<Policy | "default">[] = [
  { value: "default", label: "Default", hint: "Follows the service's policy." },
  ...OPTIONS,
];

/** The policy for a whole service. No option is selected while the service has none of its own. */
export function PolicyControl({
  value,
  onChange,
  label,
  disabled,
}: {
  value: Policy | null;
  onChange: (next: Policy) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <SegmentedControl compact label={label} disabled={disabled} options={OPTIONS} value={(value ?? "") as Policy} onChange={onChange} />
  );
}

/** A tool's own policy; "Default" follows the service. */
export function ToolPolicyControl({
  override,
  onChange,
  label,
}: {
  override: Policy | null;
  onChange: (next: Policy | null) => void;
  label: string;
}) {
  return (
    <SegmentedControl
      compact
      label={label}
      options={TOOL_OPTIONS}
      value={override ?? "default"}
      onChange={(v) => onChange(v === "default" ? null : v)}
    />
  );
}

const DOT: Record<Policy, string> = { auto: "bg-success", ask: "bg-warning", deny: "bg-destructive" };
const NAME: Record<Policy, string> = { auto: "Auto", ask: "Ask", deny: "Denied" };

/** The policy that applies to a tool now. */
export function PolicyPill({ policy }: { policy: Policy }) {
  return (
    <Pill dot={DOT[policy]} title={POLICY_HINT[policy]}>
      {NAME[policy]}
    </Pill>
  );
}
