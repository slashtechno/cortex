import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { api, extractError } from "../../../lib/api.ts";
import { FormSection } from "../../../components/FormSection.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { Input } from "../../../components/ui/input.tsx";
import { WarningBanner } from "../../../components/WarningBanner.tsx";

type TotpSetup = { secret: string; uri: string };

function TotpSetupFlow({
  setup,
  code,
  onChangeCode,
  onConfirm,
}: {
  setup: TotpSetup;
  code: string;
  onChangeCode: (code: string) => void;
  onConfirm: () => void;
}) {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);

  useEffect(() => {
    QRCode.toDataURL(setup.uri, { margin: 1, width: 200 }).then(setQrDataUrl);
  }, [setup]);

  return (
    <div className="flex flex-col gap-2">
      {qrDataUrl && (
        <img src={qrDataUrl} alt="Scan with your authenticator app" className="h-40 w-40 rounded-md border border-border" />
      )}
      <p className="text-xs text-muted-foreground">
        Scan with your authenticator app, or enter this key manually: <code className="break-all">{setup.secret}</code>
      </p>
      <Input
        placeholder="Enter 6-digit code from your authenticator app"
        value={code}
        onChange={(e) => onChangeCode(e.target.value)}
      />
      <Button size="sm" onClick={onConfirm}>
        Confirm
      </Button>
    </div>
  );
}

function TotpDisableForm({
  password,
  onChangePassword,
  onDisable,
}: {
  password: string;
  onChangePassword: (password: string) => void;
  onDisable: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        type="password"
        placeholder="Password to disable"
        value={password}
        onChange={(e) => onChangePassword(e.target.value)}
        className="min-w-0 flex-1 sm:max-w-xs"
      />
      <Button size="sm" variant="destructive" onClick={onDisable}>
        Disable 2FA
      </Button>
    </div>
  );
}

export function TotpSection() {
  const [enabled, setEnabled] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [error, setError] = useState("");

  async function refresh() {
    try {
      const res = await api.auth.totp.status.$get();
      if (!res.ok) return setError(await extractError(res, "failed to load 2FA status"));
      const data = await res.json();
      setEnabled(data.enabled);
      setRemaining(data.remainingRecoveryCodes);
    } catch {
      setError("failed to load 2FA status — check your connection");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function startSetup() {
    setError("");
    try {
      const res = await api.auth.totp.setup.$post({ json: { password: password || undefined } });
      if (!res.ok) return setError(await extractError(res, "failed to start setup"));
      setSetup(await res.json());
    } catch {
      setError("failed to start setup — check your connection");
    }
  }

  async function confirmSetup() {
    setError("");
    try {
      const res = await api.auth.totp.confirm.$post({ json: { code } });
      if (!res.ok) return setError("invalid code");
      const data = await res.json();
      setRecoveryCodes(data.recoveryCodes);
      setSetup(null);
      setCode("");
      await refresh();
    } catch {
      setError("failed to confirm — check your connection");
    }
  }

  async function disable() {
    setError("");
    try {
      const res = await api.auth.totp.disable.$post({ json: { password } });
      if (!res.ok) return setError("invalid password");
      setPassword("");
      await refresh();
    } catch {
      setError("failed to disable — check your connection");
    }
  }

  return (
    <FormSection
      title="Two-factor authentication"
      description={enabled ? `Enabled — ${remaining} recovery code(s) left.` : "Not enabled."}
      error={error}
    >
      {recoveryCodes && (
        <WarningBanner className="mb-3">
          Save these recovery codes now — shown once:
          <div className="mt-1 grid grid-cols-2 gap-1 font-mono text-sm text-foreground">
            {recoveryCodes.map((c) => (
              <span key={c}>{c}</span>
            ))}
          </div>
        </WarningBanner>
      )}

      {!enabled && !setup && (
        <Button size="sm" onClick={startSetup}>
          Enable 2FA
        </Button>
      )}

      {setup && <TotpSetupFlow setup={setup} code={code} onChangeCode={setCode} onConfirm={confirmSetup} />}

      {enabled && <TotpDisableForm password={password} onChangePassword={setPassword} onDisable={disable} />}
    </FormSection>
  );
}
