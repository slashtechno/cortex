// Passkeys in Settings, Account: add one (password, and a code when two-factor is on), list them with the address each works on, rename, and remove with the password.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Pencil, Plus, Trash2 } from "lucide-react";
import type { PasskeySummary } from "@cortex/shared";
import { api, ApiError } from "../lib/api.ts";
import { ago } from "../lib/format.ts";
import { date, useZone } from "../lib/time.ts";
import { addPasskey, passkeyBlocked, passkeyError } from "../lib/passkey.ts";
import { Button, Dialog, IconButton, Row, FormError } from "./Form.tsx";
import { Command } from "./CopyButton.tsx";
import { Empty, Loading, SectionTitle } from "./Page.tsx";
import { ReauthForm } from "./TwoFactor.tsx";
import { NameDialog } from "./NameDialog.tsx";
import { useToast } from "./Toaster.tsx";

// A passkey's name, as the server keeps it.
const PASSKEY_NAME_CHARS = 100;

export function Passkeys() {
  const qc = useQueryClient();
  const zone = useZone();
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
      <SectionTitle
        aside={
          !blocked && (
            <Button size="sm" onClick={() => setOpen({ kind: "add" })} disabled={!totp.data}>
              <Plus size={14} strokeWidth={1.75} aria-hidden /> Add passkey
            </Button>
          )
        }
      >
        Passkeys
      </SectionTitle>
      {blocked && <p className="mb-2 text-2 text-ink-3">{blocked}</p>}
      <FormError error={list.error ?? totp.error} />
      {list.isPending && <Loading />}
      {list.data?.length === 0 && <Empty title="No passkeys" detail="A passkey signs in alone, without the password or a code." />}
      {list.data?.map((p) => (
        <Row
          key={p.id}
          aside={
            <>
              <IconButton icon={Pencil} label={`Rename ${p.name}`} onClick={() => setOpen({ kind: "rename", passkey: p })} />
              <IconButton icon={Trash2} label={`Remove ${p.name}`} className="text-fail" onClick={() => setOpen({ kind: "remove", passkey: p })} />
            </>
          }
        >
          <p className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-3 text-ink">
            <KeyRound size={16} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-3" />
            <span className="truncate">{p.name}</span>
          </p>
          <p className="text-2 text-ink-3">
            <span className="font-mono text-1 break-all text-ink-2">{p.rpId}</span> · added {date(p.createdAt, zone)} · {p.lastUsedAt ? `used ${ago(p.lastUsedAt)}` : "not used yet"}
          </p>
        </Row>
      ))}
      {!!list.data?.length && (
        <div className="mt-2 grid gap-1">
          <p className="text-2 text-ink-3">Lost a device? On the server:</p>
          <Command>cortex passkeys clear</Command>
        </div>
      )}
      <Dialog open={open?.kind === "add"} onOpenChange={(o) => !o && close()} title="Add passkey">
        {open?.kind === "add" && (
          <ReauthForm
            needsCode={!!totp.data?.enabled}
            verb="Continue"
            busyVerb="Waiting for the passkey"
            onCancel={close}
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
      {open?.kind === "rename" && (
        <NameDialog
          open
          onOpenChange={(o) => !o && close()}
          title="Rename passkey"
          label="Name"
          initial={open.passkey.name}
          action="Save"
          maxLength={PASSKEY_NAME_CHARS}
          onSave={async (name) => {
            await api.renamePasskey(open.passkey.id, name);
            await qc.invalidateQueries({ queryKey: ["passkeys"] });
          }}
        />
      )}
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
              onCancel={close}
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
