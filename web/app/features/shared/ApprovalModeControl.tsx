import type { ApprovalMode } from "@cortex/shared";
import { SegmentedControl, type SegmentOption } from "../../components/SegmentedControl.tsx";

export const MODE_HINT: Record<ApprovalMode, string> = {
  strict: "Asks before every shell command and write.",
  auto: "A model decides which calls ask you. It is not a security boundary.",
};

const OPTIONS: SegmentOption<ApprovalMode>[] = [
  { value: "strict", label: "Strict", hint: MODE_HINT.strict },
  { value: "auto", label: "Auto", hint: MODE_HINT.auto },
];

export function ApprovalModeControl({
  value,
  onChange,
  label = "Approval mode",
  disabled,
}: {
  value: ApprovalMode;
  onChange: (next: ApprovalMode) => void;
  label?: string;
  disabled?: boolean;
}) {
  return <SegmentedControl compact label={label} options={OPTIONS} value={value} onChange={onChange} disabled={disabled} />;
}
