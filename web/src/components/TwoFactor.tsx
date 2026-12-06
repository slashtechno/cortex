// Two-factor sign-in in Settings, Account: set up with a QR code or the key, confirm with a code, keep the recovery codes; new codes and turning off need the password and a code.
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import { Copy, ShieldCheck } from "lucide-react";
import type { TotpSetup } from "@cortex/shared";
import { api, ApiError } from "../lib/api.ts";
import { Button, Dialog, Field, Row, TextInput, errorText } from "./Form.tsx";
import { useToast } from "./Toaster.tsx";

type Errors = { password?: string; code?: string; form?: string };
const fieldError = (e: unknown): Errors => (e instanceof ApiError && (e.field === "password" || e.field === "code") ? { [e.field]: e.message } : { form: errorText(e) });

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

export function RecoveryCodes({ codes }: { codes: string[] }) {
  const toast = useToast();
  return (
    <div>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-1 border border-rule bg-paper-sunk p-3 font-mono text-2 text-ink tabular-nums">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <Button
        variant="quiet"
        className="mt-2 h-8 text-2"
        onClick={() =>
          navigator.clipboard.writeText(codes.join("\n")).then(
            () => toast.add({ title: "Recovery codes copied" }),
            (e) => toast.add({ title: "Copying failed", description: errorText(e), type: "error" }),
          )
        }
      >
        <Copy size={14} strokeWidth={1.75} aria-hidden /> Copy codes
      </Button>
    </div>
  );
}

function Setup({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const [step, setStep] = useState<"password" | "scan" | "codes">("password");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const qr = useQr(setup?.uri ?? null);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setErrors({});
    try {
      await fn();
    } catch (e) {
      setErrors(fieldError(e));
    } finally {
      setBusy(false);
    }
  }

  if (step === "codes")
    return (
      <div className="grid gap-4">
        <p className="text-3 text-ink-2">Two-factor is on. Save these recovery codes: each works once, shown only now.</p>
        <RecoveryCodes codes={codes} />
        <div className="flex justify-end">
          <Button variant="primary" onClick={onDone}>
            Done
          </Button>
        </div>
      </div>
    );

  if (step === "scan" && setup)
    return (
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            setCodes((await api.enableTotp(code)).codes);
            await qc.invalidateQueries({ queryKey: ["totp"] });
            await qc.invalidateQueries({ queryKey: ["access"] });
            setStep("codes");
          });
        }}
      >
        <p className="text-3 text-ink-2">Scan with an authenticator app, or type the key.</p>
        <div className="flex flex-wrap items-center gap-4">
          {qr ? <img src={qr} alt="QR code for the authenticator app" width={192} height={192} className="rounded-1 bg-white p-1" /> : <div className="size-48 rounded-1 bg-paper-sunk" />}
          <div className="min-w-0 flex-1 basis-40">
            <p className="font-mono text-1 text-ink-3">key</p>
            <p className="font-mono text-2 break-all text-ink select-all">{setup.secret.match(/.{1,4}/g)?.join(" ")}</p>
          </div>
        </div>
        <Field label="Code from the app" error={errors.code}>
          {(id, d) => (
            <TextInput
              id={id}
              aria-describedby={d}
              invalid={!!errors.code}
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="font-mono text-2"
            />
          )}
        </Field>
        {errors.form && (
          <p role="alert" className="text-2 text-fail">
            {errors.form}
          </p>
        )}
        <div className="flex justify-end">
          <Button variant="primary" type="submit" disabled={busy || !code}>
            {busy ? "Checking" : "Turn on"}
          </Button>
        </div>
      </form>
    );

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          setSetup(await api.beginTotp(password));
          setPassword("");
          setStep("scan");
        });
      }}
    >
      <Field label="Password" error={errors.password}>
        {(id, d) => (
          <TextInput
            id={id}
            aria-describedby={d}
            invalid={!!errors.password}
            type="password"
            autoComplete="current-password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        )}
      </Field>
      {errors.form && (
        <p role="alert" className="text-2 text-fail">
          {errors.form}
        </p>
      )}
      <div className="flex justify-end">
        <Button variant="primary" type="submit" disabled={busy || !password}>
          {busy ? "Checking" : "Continue"}
        </Button>
      </div>
    </form>
  );
}

/** The password, and a code when `needsCode`, for a change that must not come from a borrowed signed-in browser. */
export function ReauthForm({ needsCode, verb, busyVerb, onSubmit }: { needsCode: boolean; verb: string; busyVerb: string; onSubmit: (password: string, code?: string) => Promise<void> }) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="grid gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setErrors({});
        try {
          await onSubmit(password, needsCode ? code : undefined);
        } catch (err) {
          setErrors(fieldError(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <Field label="Password" error={errors.password}>
        {(id, d) => (
          <TextInput
            id={id}
            aria-describedby={d}
            invalid={!!errors.password}
            type="password"
            autoComplete="current-password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        )}
      </Field>
      {needsCode && (
        <Field label="Code" error={errors.code} hint="From the authenticator app, or a recovery code.">
          {(id, d) => (
            <TextInput id={id} aria-describedby={d} invalid={!!errors.code} autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} className="font-mono text-2" />
          )}
        </Field>
      )}
      {errors.form && (
        <p role="alert" className="text-2 text-fail">
          {errors.form}
        </p>
      )}
      <div className="flex justify-end">
        <Button variant="primary" type="submit" disabled={busy || !password || (needsCode && !code)}>
          {busy ? busyVerb : verb}
        </Button>
      </div>
    </form>
  );
}

/** The password and a code, then `submit`: turning off, or new recovery codes, which are shown once. */
function Checked({ submit, verb, busyVerb, onDone }: { submit: (password: string, code: string) => Promise<string[] | undefined>; verb: string; busyVerb: string; onDone: () => void }) {
  const qc = useQueryClient();
  const [codes, setCodes] = useState<string[] | null>(null);
  if (codes)
    return (
      <div className="grid gap-4">
        <p className="text-3 text-ink-2">The old codes no longer work. Save these: each works once, shown only now.</p>
        <RecoveryCodes codes={codes} />
        <div className="flex justify-end">
          <Button variant="primary" onClick={onDone}>
            Done
          </Button>
        </div>
      </div>
    );
  return (
    <ReauthForm
      needsCode
      verb={verb}
      busyVerb={busyVerb}
      onSubmit={async (password, code) => {
        const fresh = await submit(password, code ?? "");
        await qc.invalidateQueries({ queryKey: ["totp"] });
        await qc.invalidateQueries({ queryKey: ["access"] });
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
      {totp.error && (
        <p role="alert" className="text-2 text-fail">
          {totp.error.message}
        </p>
      )}
      {t && (
        <Row
          aside={
            t.enabled ? (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => setOpen("codes")}>
                  New codes
                </Button>
                <Button variant="outline" onClick={() => setOpen("disable")}>
                  Turn off
                </Button>
              </div>
            ) : (
              <Button variant="primary" onClick={() => setOpen("setup")}>
                Set up
              </Button>
            )
          }
        >
          <p className="inline-flex items-center gap-1.5 text-3 text-ink">
            {t.enabled && <ShieldCheck size={16} strokeWidth={1.75} aria-hidden className="text-ok" />}
            {t.enabled ? "On" : "Off"}
          </p>
          <p className="text-2 text-ink-3">{t.enabled ? `Password sign-in asks for an app code · ${t.recoveryLeft} of 8 recovery codes left` : "Password sign-in asks for no code."}</p>
        </Row>
      )}
      {t?.enabled && (
        <p className="mt-2 text-2 text-ink-3">
          Lost the app and the codes? On the server: <code className="font-mono text-1 break-all">cortex two-factor off</code>
        </p>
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
