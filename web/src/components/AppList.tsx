// Every app under Tasks, with Select for Stop, Start and Delete on several at once.
import { CircleStop, Play } from "lucide-react";
import type { AppSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { useSelection } from "../lib/selection.ts";
import { AppRow } from "./AppRow.tsx";
import { BulkAction, BulkDelete, useBulk } from "./BulkActions.tsx";
import { SectionTitle } from "./Page.tsx";
import { SelectionBar, SelectToggle } from "./SelectionBar.tsx";

const live = (a: AppSummary) => a.state !== "stopped";
const idsOf = (apps: AppSummary[]) => apps.map((a) => a.id);

export function AppList({ apps, pathOf, linked }: { apps: AppSummary[]; pathOf: (a: AppSummary) => string; linked: string }) {
  const ids = idsOf(apps);
  const selection = useSelection(ids);
  const bulk = useBulk({ noun: "app", keys: ["apps", "activity"], selection });
  const picked = apps.filter((a) => selection.has(a.id));
  const running = apps.filter(live);
  const stopped = apps.filter((a) => !live(a));
  return (
    <section aria-label="Apps">
      <SectionTitle aside={apps.length > 1 && <SelectToggle selection={selection} />}>Apps</SectionTitle>
      <SelectionBar
        all={ids}
        selection={selection}
        noun="app"
        picks={[
          { label: "Running", ids: idsOf(running) },
          { label: "Stopped", ids: idsOf(stopped) },
        ]}
      >
        {/* Stop acts on running ones and Start on stopped ones, so each acts only where it changes something. */}
        <BulkAction bulk={bulk} icon={CircleStop} label="Stop" done="Stopped" ids={idsOf(picked.filter(live))} run={(ids) => api.bulkApps("stop", ids)} />
        <BulkAction bulk={bulk} icon={Play} label="Start" done="Started" ids={idsOf(picked.filter((a) => !live(a)))} run={(ids) => api.bulkApps("start", ids)} />
        <BulkDelete bulk={bulk} picked={picked} run={(ids) => api.bulkApps("delete", ids)} detail="Running ones stop. Their files stay." />
      </SelectionBar>
      <ul>
        {apps.map((a) => (
          <AppRow key={a.id} app={a} path={pathOf(a)} initiallyOpen={linked === `#${a.id}`} selection={selection} />
        ))}
      </ul>
    </section>
  );
}
