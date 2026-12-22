// Sign in with a passkey, or the password and then a code when two-factor is on. Until anyone has signed in, the page says where the generated password is.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { api, ApiError } from "../lib/api.ts";
import { autofillAvailable, cancelPasskey, isAbort, passkeyBlocked, passkeyError, signInWithPasskey } from "../lib/passkey.ts";
import { errorText } from "../components/Form.tsx";
import { Command } from "../components/CopyButton.tsx";
import { TabTitle } from "../components/Page.tsx";

const input = "mt-1.5 block h-11 w-full rounded-2 border border-rule-strong bg-raised px-3 font-mono text-4 outline-none focus:border-ink md:text-3";

/** `autofill` waits for a passkey picked from the password field; the page never says whether one exists. */
function LoginForm({ firstLogin, onLogin, onPasskey }: { firstLogin: boolean; onLogin: (password: string, code?: string) => Promise<void>; onPasskey?: (autofill: boolean) => Promise<void> }) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [needsCode, setNeedsCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const blocked = onPasskey ? passkeyBlocked() : null;
  const passkey = onPasskey && !blocked ? onPasskey : undefined;
  const latest = useRef(passkey);
  latest.current = passkey;
  const rearm = useRef<() => void>(() => {});
  const armed = !!passkey;

  // Offers the passkey in the password field's suggestions; a fresh challenge after a failure or when the page is shown again, as one may expire while a laptop sleeps.
  useEffect(() => {
    if (!armed) return;
    let live = true;
    const arm = async () => {
      if (!live || !(await autofillAvailable())) return;
      try {
        await latest.current?.(true);
      } catch (e) {
        if (!live || isAbort(e)) return;
        setError(passkeyError(e));
        // Only after a refused passkey: an unreachable core or a lockout would loop.
        if (e instanceof ApiError && e.status === 401) void arm();
      }
    };
    rearm.current = () => void arm();
    const shown = () => document.visibilityState === "visible" && void arm();
    document.addEventListener("visibilitychange", shown);
    void arm();
    return () => {
      live = false;
      rearm.current = () => {};
      document.removeEventListener("visibilitychange", shown);
      cancelPasskey();
    };
  }, [armed]);

  async function withPasskey() {
    if (!passkey || busy) return;
    setBusy(true);
    setError(null);
    try {
      await passkey(false);
    } catch (e) {
      setError(passkeyError(e));
      rearm.current();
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
      await onLogin(password, needsCode ? code : undefined);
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
      <label htmlFor="password" className="mt-6 block font-mono text-1 text-ink-3">
        password
      </label>
      <input
        id="password"
        type="password"
        autoComplete={passkey ? "current-password webauthn" : "current-password"}
        autoFocus={!needsCode}
        readOnly={needsCode}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        aria-invalid={!!error && !needsCode}
        aria-describedby={error ? "login-error" : undefined}
        className={`${input} read-only:text-ink-3`}
      />
      {needsCode && (
        <>
          <label htmlFor="code" className="mt-4 block font-mono text-1 text-ink-3">
            code
          </label>
          <input
            id="code"
            autoComplete="one-time-code"
            inputMode="text"
            autoFocus
            spellCheck={false}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            aria-invalid={!!error}
            aria-describedby={error ? "login-error" : "code-hint"}
            className={input}
          />
          {!error && (
            <p id="code-hint" className="mt-2 text-2 text-ink-3">
              From your authenticator app, or a recovery code.
            </p>
          )}
        </>
      )}
      {error && (
        <p id="login-error" role="alert" className="mt-2 text-2 text-fail">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={!password || busy || (needsCode && !code)}
        className="mt-4 h-11 w-full rounded-2 bg-ink text-3 font-medium text-paper transition-opacity duration-[var(--dur-instant)] disabled:opacity-40"
      >
        {busy ? "Signing in" : "Sign in"}
      </button>
      {passkey && !needsCode && (
        <button
          type="button"
          onClick={withPasskey}
          disabled={busy}
          className="mt-2 inline-flex h-11 w-full items-center justify-center gap-2 rounded-2 border border-rule-strong bg-raised text-3 font-medium text-ink transition-opacity duration-[var(--dur-instant)] disabled:opacity-40"
        >
          <KeyRound size={16} strokeWidth={1.75} aria-hidden /> Sign in with a passkey
        </button>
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

/** Back to the app that sent the browser here, else Home. */
function signedIn(navigate: (to: string, o: { replace: true }) => void) {
  const next = appNext();
  if (next) location.replace(next);
  else navigate("/", { replace: true });
}

export function Login() {
  // Always fresh: a sign-out leaves a placeholder without the passkey flag.
  const auth = useQuery({ queryKey: ["auth"], queryFn: api.auth, refetchOnMount: "always" });
  const qc = useQueryClient();
  const navigate = useNavigate();
  if (auth.data?.signedIn) {
    const next = appNext();
    if (!next) return <Navigate to="/" replace />;
    location.replace(next);
    return null;
  }
  return (
    <main className="flex min-h-dvh items-center justify-center px-6 py-10">
      <TabTitle title="Sign in" />
      {auth.error ? (
        <p role="alert" className="text-3 text-fail">
          {auth.error.message}
        </p>
      ) : (
        <LoginForm
          firstLogin={auth.data?.firstLogin ?? false}
          onLogin={async (password, code) => {
            await api.login(password, code);
            qc.clear();
            signedIn(navigate);
          }}
          onPasskey={async (autofill: boolean) => {
            await signInWithPasskey(autofill);
            qc.clear();
            signedIn(navigate);
          }}
        />
      )}
    </main>
  );
}
