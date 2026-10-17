import { DEFER_TOOLS_ABOVE } from "@cortex/shared";
import { SegmentedControl, type SegmentOption } from "../../components/SegmentedControl.tsx";

type Choice = "default" | "on" | "off";

const OPTIONS: SegmentOption<Choice>[] = [
  { value: "default", label: "Default", hint: `Small models search for a tool when the service has more than ${DEFER_TOOLS_ABOVE}; other models are offered every tool.` },
  { value: "on", label: "On", hint: "Every model searches for a tool before using it." },
  { value: "off", label: "Off", hint: "Every model is offered every tool at once." },
];

const hintFor = (value: boolean | null) => OPTIONS.find((o) => o.value === (value === null ? "default" : value ? "on" : "off"))?.hint ?? "";

/** What the setting means now; with the tool count known, what Default comes to. */
export function deferHint(value: boolean | null, toolCount?: number): string {
  if (value !== null || toolCount === undefined) return hintFor(value);
  return toolCount > DEFER_TOOLS_ABOVE
    ? `${toolCount} tools: small models search for a tool; other models are offered every tool.`
    : `${toolCount} tools: every model is offered every tool.`;
}

/** Whether a service's tools are found by searching (On) or all offered up front (Off); null is Default. */
export function DeferControl({ value, onChange, label }: { value: boolean | null; onChange: (next: boolean | null) => void; label: string }) {
  const choice: Choice = value === null ? "default" : value ? "on" : "off";
  return <SegmentedControl compact label={label} options={OPTIONS} value={choice} onChange={(v) => onChange(v === "default" ? null : v === "on")} />;
}
