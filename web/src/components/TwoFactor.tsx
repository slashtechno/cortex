// Two-factor sign-in in Settings, Account: set up with a QR code or the key, confirm with a code, keep the recovery codes; new codes and turning off need the password and a code.
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import { ShieldCheck } from "lucide-react";
import { RECOVERY_CODES, type TotpSetup } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { Button, Dialog, Field, fieldErrors, FormActions, FormError, Row, TextInput } from "./Form.tsx";
import { Command, CopyText } from "./CopyButton.tsx";
import { Loading } from "./Page.tsx";
import { ReauthForm } from "./ReauthForm.tsx";

function useQr(text: string | null) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!text) return setSrc(null);
    let live = true;
    QRCode.toDataURL(text, { margin: 1, width: 192, errorCorrectionLevel: "M" }).then(
      (d) => live && setSrc(d),
      () => live && setSrc(null),
    );
    return () => void (live = false);
  }, [text]);
  return src;
}

/** Recovery codes shown once, with what they replace and Done. */
function CodesShown({ lead, codes, onDone }: { lead: string; codes: string[]; onDone: () => void }) {
  return (
    <div className="grid gap-4">
      <p className="text-3 text-ink-2">{lead} Save these recovery codes: each works once, shown only now.</p>
      <div>
        <ul className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-1 border border-rule bg-paper-sunk p-3 font-mono text-2 text-ink tabular-nums">
          {codes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <CopyText text={codes.join("\n")} variant="quiet" className="mt-2">
          Copy codes
        </CopyText>
      </div>
      <div className="flex justify-end">
        <Button variant="primary" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}

/** Two-factor's state, which Access also shows, read again after a change. */
function useRefresh() {
  const qc = useQueryClient();
  return () => Promise.all(["totp", "access"].map((key) => qc.invalidateQueries({ queryKey: [key] })));
}

/** The password, then the QR code and a first code from the app, then the recovery codes. */
function Setup({ onDone }: { onDone: () => void }) {
  const refresh = useRefresh();
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const qr = useQr(setup?.uri ?? null);
  const enable = useMutation({
    mutationFn: async () => {
      const { codes } = await api.enableTotp(code);
      await refresh();
      setCodes(codes);
    },
  });
  const errors = fieldErrors(enable.error, "code");

  if (codes) return <CodesShown lead="Two-factor is on." codes={codes} onDone={onDone} />;

  if (setup)
    return (
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          enable.mutate();
        }}
      >
        <p className="text-3 text-ink-2">Scan with an authenticator app, or type the key.</p>
        <div className="flex flex-wrap items-center gap-4">
          {qr ? <img src={qr} alt="QR code for the authenticator app" width={192} height={192} className="rounded-1 bg-white p-1" /> : <div className="size-48 rounded-1 bg-paper-sunk" />}
          <div className="min-w-0 flex-1 basis-40">
            <p className="text-2 text-ink-3">Key</p>
            <p className="font-mono text-2 break-all text-ink select-all">{setup.secret.match(/.{1,4}/g)?.join(" ")}</p>
          </div>
        </div>
        <Field label="Code from the app" error={errors.code}>
          {(id, d) => (
            <TextInput id={id} aria-describedby={d} invalid={!!errors.code} inputMode="numeric" autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value)} mono />
          )}
        </Field>
        <FormError error={errors.form} />
        <FormActions submit="Turn on" busy="Checking" pending={enable.isPending} disabled={!code} onCancel={onDone} />
      </form>
    );

  return <ReauthForm needsCode={false} verb="Continue" busyVerb="Checking" onCancel={onDone} onSubmit={async (password) => setSetup(await api.beginTotp(password))} />;
}

/** The password and a code, then `submit`: turning off, or new recovery codes, which are shown once. */
function Checked({ submit, verb, busyVerb, onDone }: { submit: (password: string, code: string) => Promise<string[] | undefined>; verb: string; busyVerb: string; onDone: () => void }) {
  const refresh = useRefresh();
  const [codes, setCodes] = useState<string[] | null>(null);
  if (codes) return <CodesShown lead="The old codes no longer work." codes={codes} onDone={onDone} />;
  return (
    <ReauthForm
      needsCode
      verb={verb}
      busyVerb={busyVerb}
      onCancel={onDone}
      onSubmit={async (password, code) => {
        const fresh = await submit(password, code ?? "");
        await refresh();
        if (fresh) setCodes(fresh);
        else onDone();
      }}
    />
  );
}

export function TwoFactor() {
  const totp = useQuery({ queryKey: ["totp"], queryFn: api.totp });
  const [open, setOpen] = useState<"setup" | "disable" | "codes" | null>(null);
  const t = totp.data;
  return (
    <>
      <FormError error={totp.error} />
      {totp.isPending && <Loading />}
      {t && (
        <Row
          aside={
            t.enabled ? (
              <>
                <Button size="sm" onClick={() => setOpen("codes")}>
                  New codes
                </Button>
                <Button size="sm" onClick={() => setOpen("disable")}>
                  Turn off
                </Button>
              </>
            ) : (
              <Button size="sm" onClick={() => setOpen("setup")}>
                Set up
              </Button>
            )
          }
        >
          <p className="inline-flex items-center gap-1.5 text-3 text-ink">
            {t.enabled && <ShieldCheck size={16} strokeWidth={1.75} aria-hidden className="text-ok" />}
            {t.enabled ? "On" : "Off"}
          </p>
          <p className="text-2 text-ink-3">{t.enabled ? `Password sign-in asks for an app code · ${t.recoveryLeft} of ${RECOVERY_CODES} recovery codes left` : "Password sign-in asks for no code."}</p>
        </Row>
      )}
      {t?.enabled && (
        <div className="mt-2 grid gap-1">
          <p className="text-2 text-ink-3">Lost the app and the codes? On the server:</p>
          <Command>cortex two-factor off</Command>
        </div>
      )}
      <Dialog open={open === "setup"} onOpenChange={(o) => !o && setOpen(null)} title="Set up two-factor">
        {open === "setup" && <Setup onDone={() => setOpen(null)} />}
      </Dialog>
      <Dialog open={open === "disable"} onOpenChange={(o) => !o && setOpen(null)} title="Turn off two-factor">
        {open === "disable" && <Checked submit={async (p, c) => void (await api.disableTotp(p, c))} verb="Turn off" busyVerb="Turning off" onDone={() => setOpen(null)} />}
      </Dialog>
      <Dialog open={open === "codes"} onOpenChange={(o) => !o && setOpen(null)} title="New recovery codes">
        {open === "codes" && <Checked submit={async (p, c) => (await api.renewTotpCodes(p, c)).codes} verb="Replace codes" busyVerb="Replacing" onDone={() => setOpen(null)} />}
      </Dialog>
    </>
  );
}
