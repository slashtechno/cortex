import * as React from "react";
import { api } from "../lib/api.ts";
import { LoginForm } from "./LoginForm.tsx";
import { Nav } from "./Nav.tsx";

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

  return (
    // The route gets the viewport height below the nav and scrolls inside it; chat pins its composer to the bottom this way.
    <div className="flex h-dvh flex-col overflow-hidden">
      <Nav />
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}
