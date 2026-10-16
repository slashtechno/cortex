import { DEFER_TOOLS_ABOVE } from "@cortex/shared";
import { SegmentedControl, type SegmentOption } from "../../components/SegmentedControl.tsx";

type Choice = "default" | "on" | "off";

const OPTIONS: SegmentOption<Choice>[] = [
  { value: "default", label: "Default", hint: `On when the service has more than ${DEFER_TOOLS_ABOVE} tools.` },
  { value: "on", label: "On", hint: "The agent searches for a tool before using it." },
  { value: "off", label: "Off", hint: "The agent is offered every tool at once." },
];

const hintFor = (value: boolean | null) => OPTIONS.find((o) => o.value === (value === null ? "default" : value ? "on" : "off"))?.hint ?? "";

/** What the setting means now; with the tool count known, whether it is on. */
export function deferHint(value: boolean | null, toolCount?: number): string {
  if (toolCount === undefined) return hintFor(value);
  const on = value ?? toolCount > DEFER_TOOLS_ABOVE;
  const why = value === null ? ` (${toolCount} tools, ${on ? "more" : "no more"} than ${DEFER_TOOLS_ABOVE})` : "";
  return `${on ? "On" : "Off"}${why}. ${hintFor(on)}`;
}

/** Whether a service's tools are found by searching (On) or all offered up front (Off); null is Default. */
export function DeferControl({ value, onChange, label }: { value: boolean | null; onChange: (next: boolean | null) => void; label: string }) {
  const choice: Choice = value === null ? "default" : value ? "on" : "off";
  return <SegmentedControl compact label={label} options={OPTIONS} value={choice} onChange={(v) => onChange(v === "default" ? null : v === "on")} />;
}
