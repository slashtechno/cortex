// The one project choice, by project id: General under its shown name, with a search field.
import type { ReactNode } from "react";
import type { ProjectSummary } from "@cortex/shared";
import { projectLabel } from "../lib/ownership.ts";
import { Select } from "./Select.tsx";

export function ProjectPicker({
  id,
  label,
  value,
  onChange,
  projects,
  detail,
  className,
  quiet,
}: {
  id?: string;
  label?: string;
  value: string;
  onChange: (projectId: string) => void;
  projects: ProjectSummary[];
  /** A second line under a project's name. */
  detail?: (p: ProjectSummary) => ReactNode;
  className?: string;
  /** The icon of a frameless trigger, in a bar such as the composer's. */
  quiet?: ReactNode;
}) {
  const options = projects.map((p) => ({ value: p.id, label: projectLabel(p), detail: detail?.(p) }));
  return <Select id={id} label={label} value={value} onChange={onChange} options={options} placeholder="Choose a project" className={className} quiet={quiet} search />;
}
