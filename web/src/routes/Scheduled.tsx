// Scheduled: every run Cortex starts on its own (a routine, a watch, a follow-up in a task), and the forms to set and edit them.
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ListChecks, Plus } from "lucide-react";
import type { ScheduleSummary } from "@cortex/shared";
import { Button, Dialog } from "../components/Form.tsx";
import { SearchButton } from "../components/Shell.tsx";
import { PageBody, PageHeader } from "../components/Page.tsx";
import { FollowUpForm } from "../components/FollowUpForm.tsx";
import { ScheduleForm } from "../components/ScheduleForm.tsx";
import { ScheduleList } from "../components/ScheduleList.tsx";

export function Scheduled() {
  const qc = useQueryClient();
  const [form, setForm] = useState<{ schedule?: ScheduleSummary } | null>(null);
  const [selecting, setSelecting] = useState(false);
  const done = () => {
    setForm(null);
    void qc.invalidateQueries({ queryKey: ["schedules"] });
  };
  return (
    <div className="flex h-dvh flex-col max-md:h-[calc(100dvh-3.5rem-env(safe-area-inset-bottom))]">
      <PageHeader title="Scheduled">
        <SearchButton />
        <Button variant={selecting ? "outline" : "quiet"} aria-pressed={selecting} onClick={() => setSelecting((s) => !s)}>
          {selecting ? (
            "Cancel"
          ) : (
            <>
              <ListChecks size={16} strokeWidth={1.75} aria-hidden /> Select
            </>
          )}
        </Button>
        <Button variant="primary" onClick={() => setForm({})}>
          <Plus size={16} strokeWidth={1.75} aria-hidden /> New
        </Button>
      </PageHeader>
      <PageBody>
        <ScheduleList onEdit={(schedule) => setForm({ schedule })} selecting={selecting} onSelectingDone={() => setSelecting(false)} />
      </PageBody>
      <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)} title={form?.schedule ? `Edit ${form.schedule.kind}` : "New schedule"}>
        {form &&
          (form.schedule?.targetTaskId ? (
            <FollowUpForm key={form.schedule.id} taskId={form.schedule.targetTaskId} schedule={form.schedule} onDone={done} />
          ) : (
            <ScheduleForm key={form.schedule?.id ?? "new"} {...(form.schedule ? { schedule: form.schedule } : {})} onDone={done} />
          ))}
      </Dialog>
    </div>
  );
}
