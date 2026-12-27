// Scheduled: every run Cortex starts on its own, and the forms to set and edit them.
import { useState } from "react";
import { Plus } from "lucide-react";
import { useSchedules } from "../lib/schedules.ts";
import { useSelection } from "../lib/selection.ts";
import { Button } from "../components/Form.tsx";
import { SearchButton } from "../components/Shell.tsx";
import { PageBody, PageHeader } from "../components/Page.tsx";
import { ScheduleDialog, type ScheduleEdit } from "../components/ScheduleDialog.tsx";
import { ScheduleList } from "../components/ScheduleList.tsx";
import { SelectToggle } from "../components/SelectionBar.tsx";

export function Scheduled() {
  const [edit, setEdit] = useState<ScheduleEdit | null>(null);
  const schedules = useSchedules();
  const selection = useSelection((schedules.data ?? []).map((w) => w.id));
  return (
    <>
      <PageHeader title="Scheduled">
        <SearchButton />
        {(schedules.data?.length ?? 0) > 1 && <SelectToggle selection={selection} />}
        {!selection.on && (
          <Button variant="primary" size="sm" onClick={() => setEdit({})}>
            <Plus size={14} strokeWidth={1.75} aria-hidden /> New
          </Button>
        )}
      </PageHeader>
      <PageBody>
        <ScheduleList onEdit={(schedule) => setEdit({ schedule })} selection={selection} />
      </PageBody>
      <ScheduleDialog edit={edit} onClose={() => setEdit(null)} />
    </>
  );
}
