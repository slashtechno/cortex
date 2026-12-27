// Which projects something is available in, a switch each: a connection's tools, or a variable for commands.
import { projectLabel, useProjects } from "../lib/ownership.ts";
import { Button, Switch } from "./Form.tsx";

export function AvailableIn({ name, projectIds, onChange, disabled }: { name: string; projectIds: string[]; onChange: (projectIds: string[]) => void; disabled?: boolean }) {
  const projects = useProjects();
  const all = projects.data?.map((p) => p.id) ?? [];
  const every = all.every((id) => projectIds.includes(id));
  return (
    <div>
      <div className="flex items-center gap-3">
        <p className="text-2 text-ink-3">Available in</p>
        {all.length > 1 && (
          <Button size="sm" disabled={disabled} onClick={() => onChange(every ? [] : all)}>
            {every ? "Select none" : "Select all"}
          </Button>
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
        {projects.data?.map((p) => (
          // biome-ignore lint/a11y/noLabelWithoutControl: Switch renders its control inside the label
          <label key={p.id} className="flex items-center gap-2 text-2 text-ink-2">
            <Switch
              label={`${name} in ${projectLabel(p, "Tasks without a project")}`}
              checked={projectIds.includes(p.id)}
              disabled={disabled}
              onChange={(on) => onChange(on ? [...projectIds, p.id] : projectIds.filter((x) => x !== p.id))}
            />
            {projectLabel(p, "Tasks without a project")}
          </label>
        ))}
      </div>
    </div>
  );
}
