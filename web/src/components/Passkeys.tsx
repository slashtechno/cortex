// Passkeys in Settings, Account: add one (password, and a code when two-factor is on), list them with the address each works on, rename, and remove with the password.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import type { PasskeySummary } from "@cortex/shared";
import { api, ApiError } from "../lib/api.ts";
import { ago } from "../lib/format.ts";
import { addPasskey, passkeyBlocked, passkeyError } from "../lib/passkey.ts";
import { Button, Dialog, Field, Row, TextInput, errorText } from "./Form.tsx";
import { ReauthForm } from "./TwoFactor.tsx";
import { useToast } from "./Toaster.tsx";

const day = (at: number) => new Date(at).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });

function Rename({ passkey, onDone }: { passkey: PasskeySummary; onDone: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(passkey.name);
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
          await api.renamePasskey(passkey.id, name);
          await qc.invalidateQueries({ queryKey: ["passkeys"] });
          onDone();
        } catch (err) {
          setError(errorText(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <Field label="Name" error={error}>
        {(id, d) => <TextInput id={id} aria-describedby={d} invalid={!!error} autoFocus maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />}
      </Field>
      <div className="flex justify-end">
        <Button variant="primary" type="submit" disabled={busy || !name.trim()}>
          {busy ? "Saving" : "Save"}
        </Button>
      </div>
    </form>
  );
}

export function Passkeys() {
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: ["passkeys"], queryFn: api.passkeys });
  const totp = useQuery({ queryKey: ["totp"], queryFn: api.totp });
  const [open, setOpen] = useState<{ kind: "add" } | { kind: "rename" | "remove"; passkey: PasskeySummary } | null>(null);
  const blocked = passkeyBlocked();
  const close = () => setOpen(null);
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["passkeys"] });
    await qc.invalidateQueries({ queryKey: ["auth"] });
  };

  return (
    <>
      {list.error && (
        <p role="alert" className="text-2 text-fail">
          {list.error.message}
        </p>
      )}
      {list.data?.map((p) => (
        <Row
          key={p.id}
          aside={
            <>
              <Button variant="outline" onClick={() => setOpen({ kind: "rename", passkey: p })}>
                Rename
              </Button>
              <Button variant="outline" onClick={() => setOpen({ kind: "remove", passkey: p })}>
                Remove
              </Button>
            </>
          }
        >
          <p className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-3 text-ink">
            <KeyRound size={16} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-3" />
            <span className="truncate">{p.name}</span>
          </p>
          <p className="text-2 text-ink-3">
            <span className="font-mono text-1 break-all text-ink-2">{p.rpId}</span> · added {day(p.createdAt)} · {p.lastUsedAt ? `used ${ago(p.lastUsedAt)}` : "not used yet"}
          </p>
        </Row>
      ))}
      {list.data && !list.data.length && (
        <Row>
          <p className="text-3 text-ink">None</p>
          <p className="text-2 text-ink-3">A passkey signs in alone, without the password or a code.</p>
        </Row>
      )}
      <div className="mt-3">
        {blocked ? (
          <p className="text-2 text-ink-3">{blocked}</p>
        ) : (
          <Button variant="primary" onClick={() => setOpen({ kind: "add" })} disabled={!totp.data}>
            <KeyRound size={14} strokeWidth={1.75} aria-hidden /> Add passkey
          </Button>
        )}
      </div>
      {!!list.data?.length && (
        <p className="mt-2 text-2 text-ink-3">
          Lost a device? On the server: <code className="font-mono text-1 break-all">cortex passkeys clear</code>
        </p>
      )}
      <Dialog open={open?.kind === "add"} onOpenChange={(o) => !o && close()} title="Add passkey">
        {open?.kind === "add" && (
          <ReauthForm
            needsCode={!!totp.data?.enabled}
            verb="Continue"
            busyVerb="Waiting for the passkey"
            onSubmit={async (password, code) => {
              try {
                const p = await addPasskey(password, code);
                await refresh();
                close();
                toast.add({ title: "Passkey added", description: `Works on ${p.rpId}.` });
              } catch (e) {
                throw e instanceof ApiError ? e : new Error(passkeyError(e));
              }
            }}
          />
        )}
      </Dialog>
      <Dialog open={open?.kind === "rename"} onOpenChange={(o) => !o && close()} title="Rename passkey">
        {open?.kind === "rename" && <Rename passkey={open.passkey} onDone={close} />}
      </Dialog>
      <Dialog open={open?.kind === "remove"} onOpenChange={(o) => !o && close()} title="Remove passkey">
        {open?.kind === "remove" && (
          <>
            <p className="mb-4 text-3 break-words text-ink-2">
              {open.passkey.name} · <span className="font-mono text-2">{open.passkey.rpId}</span>
            </p>
            <ReauthForm
              needsCode={false}
              verb="Remove"
              busyVerb="Removing"
              onSubmit={async (password) => {
                await api.removePasskey(open.passkey.id, password);
                await refresh();
                close();
              }}
            />
          </>
        )}
      </Dialog>
    </>
  );
}
