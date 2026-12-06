// Settings, Secrets: values go in and never come back. A command gets one only by naming it while its shell switch is on.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Plus, Trash2 } from "lucide-react";
import type { SecretSummary } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { ago } from "../../lib/format.ts";
import { Button, Dialog, Field, Row, Switch, TextInput, errorText } from "../../components/Form.tsx";
import { Empty, SectionTitle } from "../../components/Page.tsx";
import { Confirm } from "../../components/Confirm.tsx";
import { Disclosure } from "../../components/ToolLine.tsx";
import { useToast } from "../../components/Toaster.tsx";

function SecretForm({ name: fixed, onDone }: { name?: string; onDone: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(fixed ?? "");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="grid gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          qc.setQueryData(["secrets"], await api.putSecret(name.trim(), value));
          onDone();
        } catch (x) {
          setError(errorText(x));
        } finally {
          setBusy(false);
        }
      }}
    >
      {!fixed && (
        <Field label="Name" hint="The environment variable a command receives, such as GITHUB_TOKEN.">
          {(id, d) => (
            <TextInput
              id={id}
              aria-describedby={d}
              value={name}
              onChange={(e) => setName(e.target.value.toUpperCase())}
              autoComplete="off"
              spellCheck={false}
              className="font-mono text-2"
              placeholder="GITHUB_TOKEN"
            />
          )}
        </Field>
      )}
      <Field label="Value">{(id) => <TextInput id={id} type="password" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" spellCheck={false} />}</Field>
      {error && (
        <p role="alert" className="text-2 text-fail">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="quiet" onClick={onDone}>
          Cancel
        </Button>
        <Button variant="primary" type="submit" disabled={busy || !value || !name.trim()}>
          {fixed ? "Replace" : "Add secret"}
        </Button>
      </div>
    </form>
  );
}

function Uses({ secret }: { secret: SecretSummary }) {
  const uses = useQuery({ queryKey: ["secret-uses", secret.id, secret.uses], queryFn: () => api.secretUses(secret.id) });
  if (uses.error)
    return (
      <p role="alert" className="text-2 text-fail">
        {uses.error.message}
      </p>
    );
  if (!uses.data) return <p className="text-2 text-ink-3">Loading</p>;
  return (
    <ul className="grid gap-0.5 font-mono text-1 text-ink-3">
      {uses.data.map((u) => (
        <li key={`${u.callId}${u.at}`} className="flex gap-2">
          <span className="shrink-0 tabular-nums">{new Date(u.at).toLocaleString()}</span>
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
  const [error, setError] = useState<string | null>(null);
  return (
    <Row
      aside={
        <>
          <span className="flex items-center gap-2 text-2 text-ink-2">
            <Switch
              label={`Let commands use ${s.name}`}
              checked={s.shell}
              onChange={async (v) => {
                setError(null);
                try {
                  qc.setQueryData(["secrets"], await api.setSecretShell(s.id, v));
                } catch (e) {
                  setError(errorText(e));
                }
              }}
            />
            Commands
          </span>
          <Button variant="quiet" onClick={() => setReplacing(true)}>
            Replace
          </Button>
          <Button variant="danger" aria-label={`Delete ${s.name}`} onClick={() => setRemoving(true)}>
            <Trash2 size={14} strokeWidth={1.75} aria-hidden />
          </Button>
        </>
      }
    >
      <p className="flex items-center gap-2 font-mono text-2 text-ink">
        <KeyRound size={14} strokeWidth={1.75} aria-hidden className="text-ink-3" /> {s.name}
      </p>
      <p className="text-2 text-ink-3">
        {s.lastUsedAt ? (
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="press -mx-1 rounded-1 px-1 underline-offset-2 hover:underline">
            Used {s.uses === 1 ? "once" : `${s.uses} times`}, last {ago(s.lastUsedAt)}
          </button>
        ) : s.shell ? (
          "Commands may name it. Not used yet."
        ) : (
          "App only. Commands cannot receive it."
        )}
      </p>
      {error && (
        <p role="alert" className="text-2 text-fail">
          {error}
        </p>
      )}
      <Disclosure open={open} id={`uses-${s.id}`}>
        <div className="pt-2">{open && <Uses secret={s} />}</div>
      </Disclosure>
      <Dialog open={replacing} onOpenChange={setReplacing} title={`Replace ${s.name}`}>
        <SecretForm name={s.name} onDone={() => (setReplacing(false), toast.add({ title: `${s.name} replaced` }))} />
      </Dialog>
      <Confirm
        open={removing}
        onOpenChange={setRemoving}
        title={`Delete ${s.name}?`}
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
          <Button onClick={() => setAdding(true)}>
            <Plus size={14} strokeWidth={1.75} aria-hidden /> Add secret
          </Button>
        }
      >
        secrets
      </SectionTitle>
      <p className="mb-2 text-2 text-ink-3">
        Stored encrypted. With Commands on, a command that lists a secret by name gets it as an environment variable, and each use is recorded here. Its output is shown as is.
      </p>
      {secrets.error && (
        <p role="alert" className="text-2 text-fail">
          {secrets.error.message}
        </p>
      )}
      {secrets.data?.length === 0 && <Empty title="No secrets" detail="Add a token a command needs, such as GITHUB_TOKEN." />}
      {secrets.data?.map((s) => (
        <SecretRow key={s.id} s={s} />
      ))}
      <Dialog open={adding} onOpenChange={setAdding} title="Add a secret">
        <SecretForm onDone={() => (setAdding(false), toast.add({ title: "Secret added" }))} />
      </Dialog>
    </>
  );
}
