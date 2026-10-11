import * as React from "react";
import { api } from "../lib/api.ts";
import { LoginForm } from "./LoginForm.tsx";

type Status = "checking" | "authed" | "anon";

// Client-only (the app is ssr:false): checks the session cookie on mount, then renders the login form or the app.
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

  return <div className="flex h-dvh flex-col overflow-hidden">{children}</div>;
}
