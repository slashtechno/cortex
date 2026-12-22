// Every app under Tasks, with Select for Stop, Start and Delete on several at once.
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CircleStop, Play, Trash2 } from "lucide-react";
import type { AppSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { count } from "../lib/format.ts";
import { useSelection } from "../lib/selection.ts";
import { AppRow } from "./AppRow.tsx";
import { Confirm } from "./Confirm.tsx";
import { Button, errorText } from "./Form.tsx";
import { SectionTitle } from "./Page.tsx";
import { SelectionBar, SelectToggle } from "./SelectionBar.tsx";
import { useToast } from "./Toaster.tsx";

type Action = "stop" | "start" | "delete";
const DONE: Record<Action, string> = { stop: "Stopped", start: "Started", delete: "Deleted" };
const live = (a: AppSummary) => a.state !== "stopped";

export function AppList({ apps, pathOf, linked }: { apps: AppSummary[]; pathOf: (a: AppSummary) => string; linked: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [selecting, setSelecting] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const selection = useSelection(apps.map((a) => a.id));
  const picked = apps.filter((a) => selection.has(a.id));
  // Stop acts on running ones and Start on stopped ones, so each acts only where it changes something.
  const target = (action: Action) => picked.filter((a) => (action === "delete" ? true : action === "stop" ? live(a) : !live(a))).map((a) => a.id);
  const run = useMutation({
    mutationFn: (action: Action) => api.bulkApps(action, target(action)),
    onSuccess: async (r, action) => {
      for (const key of ["apps", "activity"]) await qc.invalidateQueries({ queryKey: [key] });
      toast.add({ title: `${DONE[action]} ${count(r.count, "app")}` });
      for (const f of r.failed) toast.add({ title: `${f.name} did not ${action}`, description: f.error, type: "error" });
      selection.clear();
      setSelecting(false);
    },
    // Confirm shows a failed delete itself.
    onError: (e, action) => action !== "delete" && toast.add({ title: "Could not change them", description: errorText(e), type: "error" }),
  });
  return (
    <section aria-label="Apps">
      <SectionTitle aside={apps.length > 1 && <SelectToggle selecting={selecting} onChange={(on) => (selection.clear(), setSelecting(on))} />}>Apps</SectionTitle>
      {selecting && (
        <SelectionBar
          all={apps.map((a) => a.id)}
          selection={selection}
          noun="app"
          picks={[
            { label: "Running", ids: apps.filter(live).map((a) => a.id) },
            { label: "Stopped", ids: apps.filter((a) => !live(a)).map((a) => a.id) },
          ]}
        >
          {target("stop").length > 0 && (
            <Button variant="quiet" size="sm" disabled={run.isPending} onClick={() => run.mutate("stop")}>
              <CircleStop size={14} strokeWidth={1.75} aria-hidden /> Stop
            </Button>
          )}
          {target("start").length > 0 && (
            <Button variant="quiet" size="sm" disabled={run.isPending} onClick={() => run.mutate("start")}>
              <Play size={14} strokeWidth={1.75} aria-hidden /> Start
            </Button>
          )}
          <Button variant="danger" size="sm" disabled={!picked.length || run.isPending} onClick={() => setConfirm(true)}>
            <Trash2 size={14} strokeWidth={1.75} aria-hidden /> Delete
          </Button>
          <Confirm
            open={confirm}
            onOpenChange={setConfirm}
            title={`Delete ${count(picked.length, "app")}`}
            path={picked.map((a) => a.name).join(", ")}
            detail="Running ones stop. Their files stay."
            action="Delete"
            onConfirm={async () => void (await run.mutateAsync("delete"))}
          />
        </SelectionBar>
      )}
      <ul>
        {apps.map((a) => (
          <AppRow key={a.id} app={a} path={pathOf(a)} initiallyOpen={linked === `#${a.id}`} selection={selecting ? selection : null} />
        ))}
      </ul>
    </section>
  );
}
