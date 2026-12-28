// The one project choice, by project id, Uncategorized included, with a search field.
import type { ReactNode } from "react";
import { UNCATEGORIZED, type ProjectSummary } from "@cortex/shared";
import { Select } from "./Select.tsx";

export function ProjectPicker({
  id,
  label,
  value,
  onChange,
  projects,
  detail,
  uncategorized,
  quiet,
}: {
  id?: string;
  label?: string;
  value: string;
  onChange: (projectId: string) => void;
  projects: ProjectSummary[];
  /** A second line under a project's name. */
  detail?: (p: ProjectSummary) => ReactNode;
  /** What Uncategorized is called where its name alone would mislead. */
  uncategorized?: string;
  /** The icon of a frameless trigger, in a bar such as the composer's. */
  quiet?: ReactNode;
}) {
  const options = projects.map((p) => ({ value: p.id, label: (p.id === UNCATEGORIZED && uncategorized) || p.name, detail: detail?.(p) }));
  return <Select id={id} label={label} value={value} onChange={onChange} options={options} placeholder="Choose a project" quiet={quiet} search />;
}
