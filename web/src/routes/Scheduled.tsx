// Scheduled: every run Cortex starts on its own (a routine, a watch, a follow-up in a task), and the forms to set and edit them.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import type { ScheduleSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { Button, Dialog } from "../components/Form.tsx";
import { SearchButton } from "../components/Shell.tsx";
import { Page, PageBody, PageHeader } from "../components/Page.tsx";
import { FollowUpForm } from "../components/FollowUpForm.tsx";
import { ScheduleForm } from "../components/ScheduleForm.tsx";
import { ScheduleList } from "../components/ScheduleList.tsx";
import { SelectToggle } from "../components/SelectionBar.tsx";

export function Scheduled() {
  const qc = useQueryClient();
  const [form, setForm] = useState<{ schedule?: ScheduleSummary } | null>(null);
  const [selecting, setSelecting] = useState(false);
  const schedules = useQuery({ queryKey: ["schedules"], queryFn: api.schedules });
  const done = () => {
    setForm(null);
    void qc.invalidateQueries({ queryKey: ["schedules"] });
  };
  return (
    <Page>
      <PageHeader title="Scheduled">
        <SearchButton />
        {(selecting || (schedules.data?.length ?? 0) > 1) && <SelectToggle selecting={selecting} onChange={setSelecting} />}
        {!selecting && (
          <Button variant="primary" size="sm" onClick={() => setForm({})}>
            <Plus size={14} strokeWidth={1.75} aria-hidden /> New
          </Button>
        )}
      </PageHeader>
      <PageBody>
        <ScheduleList onEdit={(schedule) => setForm({ schedule })} selecting={selecting} onSelectingDone={() => setSelecting(false)} />
      </PageBody>
      <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)} title={form?.schedule ? "Edit schedule" : "New schedule"}>
        {form &&
          (form.schedule?.targetTaskId ? (
            <FollowUpForm key={form.schedule.id} taskId={form.schedule.targetTaskId} schedule={form.schedule} onDone={done} />
          ) : (
            <ScheduleForm key={form.schedule?.id ?? "new"} schedule={form.schedule} onDone={done} />
          ))}
      </Dialog>
    </Page>
  );
}
