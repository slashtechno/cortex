import { useEffect, useState } from "react";
import type { SkillInfo } from "@cortex/shared";
import { api, extractError } from "../../lib/api.ts";
import { FormSection } from "../../components/FormSection.tsx";
import { EmptyState } from "../../components/EmptyState.tsx";
import { ListSkeleton } from "../../components/ListSkeleton.tsx";

/** The skills in the workspace. The agent writes them; the files editor below changes them by hand. */
export function SkillsListSection() {
  const [skills, setSkills] = useState<SkillInfo[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.skills
      .$get()
      .then(async (r) => {
        if (r.ok) setSkills((await r.json()) as SkillInfo[]);
        else setError(await extractError(r, "failed to load skills"));
      })
      .catch(() => setError("failed to load skills — check your connection"));
  }, []);

  return (
    <FormSection title="Skills" description="Folders with a SKILL.md that the agent reads when a task matches. No approval is needed to add one." error={error}>
      {skills === null ? (
        <ListSkeleton rows={2} rowClassName="h-14" />
      ) : skills.length === 0 ? (
        <EmptyState title="No skills yet">The agent writes one when it works out something repeatable.</EmptyState>
      ) : (
        <ul className="grid max-w-3xl gap-2">
          {skills.map((s) => (
            <li key={s.name} className="grid gap-0.5 rounded-lg border bg-card px-3 py-2">
              <span className="text-sm font-medium">{s.name}</span>
              {s.description && <span className="text-xs text-muted-foreground">{s.description}</span>}
              <code className="text-[11px] break-all text-muted-foreground">{s.path}</code>
            </li>
          ))}
        </ul>
      )}
    </FormSection>
  );
}
