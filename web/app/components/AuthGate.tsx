import * as React from "react";
import { api } from "../lib/api.ts";
import { Button } from "./ui/button.tsx";
import { Input } from "./ui/input.tsx";
import { Checkbox } from "./ui/checkbox.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card.tsx";
import { Nav } from "./Nav.tsx";

type Status = "checking" | "authed" | "anon";

// Client-only gate (this app is ssr:false) — checks the session cookie once
// on mount, then renders either the login form or the real app. Not a
// route-level loader: with no server render, a loader here would just be
// this same effect one layer up, for no benefit.
export function AuthGate({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = React.useState<Status>("checking");

  const check = React.useCallback(() => {
    api.auth.session
      .$get()
      .then((res) => setStatus(res.ok ? "authed" : "anon"))
      .catch(() => setStatus("anon"));
  }, []);

  React.useEffect(check, [check]);

  if (status === "checking") return null;
  if (status === "anon") return <LoginForm onSuccess={check} />;

  return (
    // Full-height column: Nav takes its natural size, the route below gets
    // exactly the remaining viewport height and scrolls internally. Most
    // routes don't care (their content just scrolls inside this div instead
    // of the body — no visible difference); chat.tsx is the one that relies
    // on this to pin its composer to the bottom instead of the page bottom.
    <div className="flex h-dvh flex-col overflow-hidden">
      <Nav />
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}

function LoginForm({ onSuccess }: { onSuccess: () => void }) {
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
      .catch(() => {});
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
          <CardTitle>Sign in to Cortex</CardTitle>
        </CardHeader>
        <CardContent>
          {generatedPassword && (
            <div className="mb-4 rounded-md border border-warning/40 bg-warning/10 p-3 text-xs text-warning">
              First boot — generated password:
              <div className="mt-1 select-all font-mono text-sm text-foreground">{generatedPassword}</div>
            </div>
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
            {error && <p className="text-xs text-destructive">{error}</p>}
            <Button type="submit" disabled={submitting || !password}>
              {submitting ? "Signing in…" : "Sign in"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
