// Settings, Permissions, the environment variables: values go in and never come back. Commands in the chosen projects get them.
import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Pencil, Plus, Trash2 } from "lucide-react";
import type { VariableSummary } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { projectLabel, useProjects } from "../../lib/ownership.ts";
import { AvailableIn } from "../../components/AvailableIn.tsx";
import { Button, Dialog, Field, fieldErrors, FormActions, IconButton, Row, TextInput, FormError } from "../../components/Form.tsx";
import { Empty, SectionTitle, Loading } from "../../components/Page.tsx";
import { Confirm } from "../../components/Confirm.tsx";
import { Disclosure, FoldButton } from "../../components/Fold.tsx";
import { useToast } from "../../components/Toaster.tsx";

function VariableForm({ name: fixed, onDone, onCancel }: { name?: string; onDone: () => void; onCancel: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(fixed ?? "");
  const [value, setValue] = useState("");
  const save = useMutation({
    mutationFn: () => api.putVariable(name.trim(), value),
    onSuccess: (all) => (qc.setQueryData(["variables"], all), onDone()),
  });
  const errors = fieldErrors(save.error, ...(fixed ? [] : ["name" as const]), "value");
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      {!fixed && (
        <Field label="Name" error={errors.name}>
          {(id, d) => (
            <TextInput
              id={id}
              aria-describedby={d}
              invalid={!!errors.name}
              value={name}
              onChange={(e) => setName(e.target.value)}
              mono
              autoCapitalize="none"
              spellCheck={false}
              placeholder="GITHUB_TOKEN"
            />
          )}
        </Field>
      )}
      <Field label="Value" error={errors.value}>
        {(id, d) => <TextInput id={id} aria-describedby={d} invalid={!!errors.value} type="password" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" spellCheck={false} />}
      </Field>
      <FormError error={errors.form} />
      <FormActions submit={fixed ? "Replace" : "Add variable"} busy={fixed ? "Replacing" : "Adding"} pending={save.isPending} disabled={!value || !name.trim()} onCancel={onCancel} />
    </form>
  );
}

function VariableRow({ v }: { v: VariableSummary }) {
  const qc = useQueryClient();
  const toast = useToast();
  const projects = useProjects();
  const [open, setOpen] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const foldId = useId();
  const move = useMutation({ mutationFn: (ids: string[]) => api.setVariableProjects(v.id, ids), onSuccess: (all) => qc.setQueryData(["variables"], all) });
  const all = projects.data ?? [];
  const on = all.filter((p) => v.projectIds.includes(p.id));
  const where = !on.length
    ? "Not available in any project"
    : on.length === all.length
      ? "Available in every project"
      : on.length <= 2
        ? `Available in ${on.map(projectLabel).join(" and ")}`
        : `Available in ${on.length} projects`;
  return (
    <Row
      aside={
        <>
          <IconButton icon={Pencil} label={`Replace ${v.name}`} onClick={() => setReplacing(true)} />
          <IconButton icon={Trash2} label={`Delete ${v.name}`} className="text-fail" onClick={() => setRemoving(true)} />
        </>
      }
    >
      <p className="flex items-center gap-2 font-mono text-2 break-all text-ink">
        <KeyRound size={14} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-3" /> {v.name}
      </p>
      {projects.data && (
        <>
          <FoldButton open={open} onToggle={() => setOpen(!open)} controls={foldId}>
            {where}
          </FoldButton>
          <Disclosure open={open} id={foldId}>
            <div className="pt-2">
              <AvailableIn name={v.name} projectIds={v.projectIds} disabled={move.isPending} onChange={move.mutate} />
            </div>
          </Disclosure>
        </>
      )}
      <FormError error={move.error} />
      <Dialog open={replacing} onOpenChange={setReplacing} title={`Replace ${v.name}`}>
        <VariableForm name={v.name} onDone={() => (setReplacing(false), toast.add({ title: `${v.name} replaced` }))} onCancel={() => setReplacing(false)} />
      </Dialog>
      <Confirm
        open={removing}
        onOpenChange={setRemoving}
        title="Delete variable"
        path={v.name}
        detail="Commands no longer get it. A running app keeps it until it restarts."
        action="Delete"
        onConfirm={async () => {
          await api.deleteVariable(v.id);
          await qc.invalidateQueries({ queryKey: ["variables"] });
        }}
      />
    </Row>
  );
}

export function Variables() {
  const variables = useQuery({ queryKey: ["variables"], queryFn: api.variables });
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  return (
    <>
      <SectionTitle
        aside={
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus size={14} strokeWidth={1.75} aria-hidden /> Add variable
          </Button>
        }
      >
        Environment variables
      </SectionTitle>
      <p className="mb-2 text-2 text-ink-3">Commands get these, and the agent can read them. Use tokens with little access.</p>
      <FormError error={variables.error} />
      {variables.isPending && <Loading />}
      {variables.data?.length === 0 && <Empty title="No variables" detail="Add a token, such as GITHUB_TOKEN." />}
      {variables.data?.map((v) => (
        <VariableRow key={v.id} v={v} />
      ))}
      <Dialog open={adding} onOpenChange={setAdding} title="Add a variable">
        <VariableForm onDone={() => (setAdding(false), toast.add({ title: "Variable added" }))} onCancel={() => setAdding(false)} />
      </Dialog>
    </>
  );
}
