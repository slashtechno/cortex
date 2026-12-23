// Settings, Permissions, the secrets: values go in and never come back. A command gets one by naming it.
import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Pencil, Plus, Trash2 } from "lucide-react";
import type { SecretSummary } from "@cortex/shared";
import { api, loadError } from "../../lib/api.ts";
import { ago } from "../../lib/format.ts";
import { dateTime, useZone } from "../../lib/time.ts";
import { Button, Dialog, Field, fieldErrors, FormActions, IconButton, Row, TextInput, FormError } from "../../components/Form.tsx";
import { Empty, SectionTitle, Loading } from "../../components/Page.tsx";
import { Confirm } from "../../components/Confirm.tsx";
import { Disclosure, FoldButton } from "../../components/Fold.tsx";
import { useToast } from "../../components/Toaster.tsx";

function SecretForm({ name: fixed, onDone, onCancel }: { name?: string; onDone: () => void; onCancel: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(fixed ?? "");
  const [value, setValue] = useState("");
  const save = useMutation({
    mutationFn: () => api.putSecret(name.trim(), value),
    onSuccess: (all) => (qc.setQueryData(["secrets"], all), onDone()),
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
        <Field label="Environment variable" error={errors.name}>
          {(id, d) => <TextInput id={id} aria-describedby={d} invalid={!!errors.name} value={name} onChange={(e) => setName(e.target.value.toUpperCase())} mono placeholder="GITHUB_TOKEN" />}
        </Field>
      )}
      <Field label="Value" error={errors.value}>
        {(id, d) => <TextInput id={id} aria-describedby={d} invalid={!!errors.value} type="password" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" spellCheck={false} />}
      </Field>
      <FormError error={errors.form} />
      <FormActions submit={fixed ? "Replace" : "Add secret"} busy={fixed ? "Replacing" : "Adding"} pending={save.isPending} disabled={!value || !name.trim()} onCancel={onCancel} />
    </form>
  );
}

function Uses({ secret }: { secret: SecretSummary }) {
  const zone = useZone();
  const uses = useQuery({ queryKey: ["secret-uses", secret.id, secret.uses], queryFn: () => api.secretUses(secret.id) });
  if (loadError(uses)) return <FormError error={loadError(uses)} />;
  if (!uses.data) return <Loading />;
  return (
    <ul className="grid gap-0.5 font-mono text-1 text-ink-3">
      {uses.data.map((u) => (
        <li key={`${u.callId}${u.at}`} className="flex gap-2">
          <span className="shrink-0 tabular-nums">{dateTime(u.at, zone)}</span>
          <span className="min-w-0 truncate">
            {u.tool} · {u.taskTitle ?? "deleted task"}
          </span>
        </li>
      ))}
    </ul>
  );
}

function SecretRow({ s }: { s: SecretSummary }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const usesId = useId();
  return (
    <Row
      aside={
        <>
          <IconButton icon={Pencil} label={`Replace ${s.name}`} onClick={() => setReplacing(true)} />
          <IconButton icon={Trash2} label={`Delete ${s.name}`} className="text-fail" onClick={() => setRemoving(true)} />
        </>
      }
    >
      <p className="flex items-center gap-2 font-mono text-2 text-ink">
        <KeyRound size={14} strokeWidth={1.75} aria-hidden className="text-ink-3" /> {s.name}
      </p>
      {s.lastUsedAt ? (
        <>
          <FoldButton open={open} onToggle={() => setOpen(!open)} controls={usesId}>
            Used {s.uses === 1 ? "once" : `${s.uses} times`}, last {ago(s.lastUsedAt)}
          </FoldButton>
          <Disclosure open={open} id={usesId}>
            <div className="pt-2">{open && <Uses secret={s} />}</div>
          </Disclosure>
        </>
      ) : (
        <p className="text-2 text-ink-3">Not used yet</p>
      )}
      <Dialog open={replacing} onOpenChange={setReplacing} title={`Replace ${s.name}`}>
        <SecretForm name={s.name} onDone={() => (setReplacing(false), toast.add({ title: `${s.name} replaced` }))} onCancel={() => setReplacing(false)} />
      </Dialog>
      <Confirm
        open={removing}
        onOpenChange={setRemoving}
        title="Delete secret"
        path={s.name}
        detail="Commands that name it will not run until it is added again."
        action="Delete"
        onConfirm={async () => {
          await api.deleteSecret(s.id);
          await qc.invalidateQueries({ queryKey: ["secrets"] });
        }}
      />
    </Row>
  );
}

export function Secrets() {
  const secrets = useQuery({ queryKey: ["secrets"], queryFn: api.secrets });
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  return (
    <>
      <SectionTitle
        aside={
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus size={14} strokeWidth={1.75} aria-hidden /> Add secret
          </Button>
        }
      >
        Secrets
      </SectionTitle>
      <p className="mb-2 text-2 text-ink-3">Encrypted until a command uses one; then any task can read it. Output is not redacted.</p>
      <FormError error={secrets.error} />
      {secrets.isPending && <Loading />}
      {secrets.data?.length === 0 && <Empty title="No secrets" detail="Add a token, such as GITHUB_TOKEN." />}
      {secrets.data?.map((s) => (
        <SecretRow key={s.id} s={s} />
      ))}
      <Dialog open={adding} onOpenChange={setAdding} title="Add a secret">
        <SecretForm onDone={() => (setAdding(false), toast.add({ title: "Secret added" }))} onCancel={() => setAdding(false)} />
      </Dialog>
    </>
  );
}
