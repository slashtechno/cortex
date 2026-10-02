import * as React from "react";
import { api } from "../lib/api.ts";
import { APP_NAME } from "../lib/appName.ts";
import { Button } from "./ui/button.tsx";
import { Input } from "./ui/input.tsx";
import { Checkbox } from "./ui/checkbox.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card.tsx";
import { Notice } from "./Notice.tsx";
import { WarningBanner } from "./WarningBanner.tsx";

export function LoginForm({ onSuccess }: { onSuccess: () => void }) {
  const [password, setPassword] = React.useState("");
  const [code, setCode] = React.useState("");
  const [remember, setRemember] = React.useState(true);
  const [needsCode, setNeedsCode] = React.useState(false);
  const [generatedPassword, setGeneratedPassword] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    api.auth.status
      .$get()
      .then((res) => res.json())
      .then((data) => {
        setNeedsCode(data.totpEnabled);
        setGeneratedPassword(data.generatedPassword);
      })
      .catch(() => {
        // Offline: submit still works and reports its own error; the TOTP field just stays hidden.
      });
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.auth.login.$post({ json: { password, code: code || undefined, remember } });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError("error" in body && typeof body.error === "string" ? body.error : "Login failed");
        return;
      }
      onSuccess();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Sign in to {APP_NAME}</CardTitle>
        </CardHeader>
        <CardContent>
          {generatedPassword && (
            <WarningBanner className="mb-4">
              First boot — generated password:
              <div className="mt-1 select-all font-mono text-sm text-foreground">{generatedPassword}</div>
            </WarningBanner>
          )}
          <form onSubmit={submit} className="flex flex-col gap-3">
            <Input
              type="password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoFocus
            />
            {needsCode && (
              <Input
                type="text"
                placeholder="TOTP or recovery code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            )}
            {needsCode && (
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <Checkbox checked={remember} onCheckedChange={(v) => setRemember(v === true)} />
                Remember this browser for 30 days
              </label>
            )}
            <Notice>{error}</Notice>
            <Button type="submit" disabled={submitting || !password}>
              {submitting ? "Signing in…" : "Sign in"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
