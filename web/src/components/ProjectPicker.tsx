// The one project choice, by project id: General under its shown name, and a search field when there are many.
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
}: {
  id?: string;
  label?: string;
  value: string;
  onChange: (projectId: string) => void;
  projects: ProjectSummary[];
  /** A second line under a project's name. */
  detail?: (p: ProjectSummary) => ReactNode;
  className?: string;
}) {
  const options = projects.map((p) => ({ value: p.id, label: projectLabel(p), detail: detail?.(p) }));
  return <Select id={id} label={label} value={value} onChange={onChange} groups={[{ label: "", options }]} placeholder="Choose a project" className={className} />;
}
