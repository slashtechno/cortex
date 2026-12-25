// Sign in with a passkey, or the password and then a code when two-factor is on. Until anyone has signed in, the page says where the generated password is.
import { useEffect, useEffectEvent, useReducer, useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { api, ApiError } from "../lib/api.ts";
import { untilAnswered } from "../lib/queries.ts";
import { autofillAvailable, cancelPasskey, isAbort, passkeyBlocked, passkeyError, signInWithPasskey } from "../lib/passkey.ts";
import { Button, errorText, Field, TextInput } from "../components/Form.tsx";
import { Command } from "../components/CopyButton.tsx";
import { LoadState, TabTitle } from "../components/Page.tsx";

/** The page never says whether a passkey exists. */
function LoginForm({ firstLogin, onSignedIn }: { firstLogin: boolean; onSignedIn: () => void }) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [needsCode, setNeedsCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const blocked = passkeyBlocked();
  const armed = !blocked;
  const [round, rearm] = useReducer((n: number) => n + 1, 0);
  const autofilled = useEffectEvent(onSignedIn);

  // Offers the passkey in the password field's suggestions; a fresh challenge after a failure or when the page is shown again, as one may expire while a laptop sleeps.
  useEffect(() => {
    if (!armed) return;
    let live = true;
    const offer = async () => {
      if (!(await autofillAvailable()) || !live) return;
      try {
        await signInWithPasskey(true);
        autofilled();
      } catch (e) {
        if (!live || isAbort(e)) return;
        setError(passkeyError(e));
        // Only after a refused passkey: an unreachable core or a lockout would loop.
        if (e instanceof ApiError && e.status === 401) rearm();
      }
    };
    const shown = () => document.visibilityState === "visible" && rearm();
    document.addEventListener("visibilitychange", shown);
    void offer();
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", shown);
      cancelPasskey();
    };
  }, [armed, round]);

  async function withPasskey() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await signInWithPasskey();
      onSignedIn();
    } catch (e) {
      setError(passkeyError(e));
      rearm();
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!password || busy || (needsCode && !code)) return;
    setBusy(true);
    setError(null);
    try {
      await api.login(password, needsCode ? code : undefined);
      onSignedIn();
    } catch (err) {
      // The server asks for the second step after a right password.
      if (err instanceof ApiError && err.field === "code" && !needsCode) setNeedsCode(true);
      else setError(errorText(err));
      if (needsCode) setCode("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="w-full max-w-sm">
      <p className="font-mono text-2 font-medium tracking-tight text-ink">cortex</p>
      <h1 className="mt-8 text-5 font-semibold tracking-tight">Sign in</h1>
      <input type="text" name="username" autoComplete="username" value="cortex" readOnly hidden />
      <div className="mt-6 grid gap-4">
        <Field label="Password" error={!needsCode && error}>
          {(id, d) => (
            <TextInput
              id={id}
              aria-describedby={d}
              invalid={!needsCode && !!error}
              type="password"
              autoComplete={armed ? "current-password webauthn" : "current-password"}
              autoFocus
              readOnly={needsCode}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-11 read-only:text-ink-3"
            />
          )}
        </Field>
        {needsCode && (
          <Field label="Code" error={error} hint="From the authenticator app, or a recovery code.">
            {(id, d) => (
              <TextInput id={id} aria-describedby={d} invalid={!!error} mono autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value)} className="h-11" />
            )}
          </Field>
        )}
      </div>
      <Button type="submit" variant="primary" disabled={!password || busy || (needsCode && !code)} className="mt-4 h-11 w-full">
        {busy ? "Signing in" : "Sign in"}
      </Button>
      {armed && !needsCode && (
        <Button onClick={withPasskey} disabled={busy} className="mt-2 h-11 w-full">
          <KeyRound size={16} strokeWidth={1.75} aria-hidden /> Sign in with a passkey
        </Button>
      )}
      {blocked && <p className="mt-3 text-2 text-ink-3">{blocked}</p>}
      {firstLogin && (
        <div className="mt-6 grid gap-1.5 border-t border-rule pt-4">
          <p className="text-2 text-ink-2">First sign-in? Get the password with</p>
          <Command>docker compose exec core cortex password show</Command>
        </div>
      )}
    </form>
  );
}

/** The app sign-in step that sent the browser here, to return to; only that path, which checks the app itself, so `next` is no open redirect. */
const appNext = () => {
  const next = new URLSearchParams(location.search).get("next");
  return next?.startsWith("/api/auth/app?") ? next : null;
};

export function Login() {
  // Always fresh: a sign-out leaves a placeholder without the passkey flag.
  const auth = useQuery({ queryKey: ["auth"], queryFn: api.auth, refetchOnMount: "always", refetchInterval: untilAnswered });
  const qc = useQueryClient();
  const navigate = useNavigate();
  const next = appNext();
  // The page AuthGate turned away; a link cannot set it.
  const from = (useLocation().state as { from?: string } | null)?.from ?? "/";
  if (auth.data?.signedIn) {
    if (!next) return <Navigate to={from} replace />;
    location.replace(next);
    return null;
  }
  return (
    <main className="flex min-h-[var(--screen)] items-center justify-center px-6 py-10">
      <TabTitle title="Sign in" />
      {!auth.data ? (
        <LoadState of={auth} className="transition-opacity delay-500 starting:opacity-0" />
      ) : (
        <LoginForm
          firstLogin={auth.data.firstLogin}
          onSignedIn={() => {
            qc.clear();
            if (next) location.replace(next);
            else navigate(from, { replace: true });
          }}
        />
      )}
    </main>
  );
}
