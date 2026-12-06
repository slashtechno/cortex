// Sign in with the password, then a code when two-factor is on. Until anyone has signed in, the page says where the generated one is.
import { useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../lib/api.ts";

const input = "mt-1.5 block h-11 w-full rounded-2 border border-rule-strong bg-raised px-3 font-mono text-4 outline-none focus:border-ink md:text-3";

export function LoginForm({ firstLogin, onLogin, askCode = false }: { firstLogin: boolean; onLogin: (password: string, code?: string) => Promise<void>; askCode?: boolean }) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [needsCode, setNeedsCode] = useState(askCode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      else setError(err instanceof Error ? err.message : String(err));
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
        autoComplete="current-password"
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
              The 6-digit code from the authenticator app, or a recovery code.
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
      {firstLogin && (
        <p className="mt-6 border-t border-rule pt-4 text-2 leading-relaxed text-ink-2">
          Find the password with <code className="font-mono text-1 text-ink">docker compose exec core cortex password show</code>, or in{" "}
          <code className="font-mono text-1 text-ink">data/initial-password</code> for a local install.
        </p>
      )}
    </form>
  );
}

export function Login() {
  const auth = useQuery({ queryKey: ["auth"], queryFn: api.auth });
  const qc = useQueryClient();
  const navigate = useNavigate();
  if (auth.data?.signedIn) return <Navigate to="/" replace />;
  return (
    <main className="flex min-h-dvh items-center justify-center px-6 py-10">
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
            navigate("/", { replace: true });
          }}
        />
      )}
    </main>
  );
}
