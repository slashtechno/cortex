// Scheduled: every run Cortex starts on its own (a routine, a watch, a follow-up in a task), and the forms to set and edit them.
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import type { WakeSummary } from "@cortex/shared";
import { Button, Dialog } from "../components/Form.tsx";
import { PageBody, PageHeader } from "../components/Page.tsx";
import { FollowUpForm } from "../components/FollowUpForm.tsx";
import { WakeForm } from "../components/WakeForm.tsx";
import { WakeList } from "../components/WakeList.tsx";

export function Scheduled() {
  const qc = useQueryClient();
  const [form, setForm] = useState<{ wake?: WakeSummary } | null>(null);
  const done = () => {
    setForm(null);
    void qc.invalidateQueries({ queryKey: ["wakes"] });
  };
  return (
    <div className="flex h-dvh flex-col max-md:h-[calc(100dvh-3.5rem-env(safe-area-inset-bottom))]">
      <PageHeader title="Scheduled">
        <Button variant="primary" onClick={() => setForm({})}>
          <Plus size={16} strokeWidth={1.75} aria-hidden /> New
        </Button>
      </PageHeader>
      <PageBody>
        <WakeList onEdit={(wake) => setForm({ wake })} />
      </PageBody>
      <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)} title={form?.wake ? `Edit ${form.wake.kind}` : "New scheduled run"}>
        {form &&
          (form.wake?.targetTaskId ? (
            <FollowUpForm key={form.wake.id} taskId={form.wake.targetTaskId} wake={form.wake} onDone={done} />
          ) : (
            <WakeForm key={form.wake?.id ?? "new"} {...(form.wake ? { wake: form.wake } : {})} onDone={done} />
          ))}
      </Dialog>
    </div>
  );
}
