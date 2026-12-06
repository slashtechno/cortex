// Everything behind login: checks the session before the shell opens its stream, and goes to /login on any 401.
// Until a provider and a default model exist, it sends every page but Settings to the first-run setup.
import { useEffect } from "react";
import { Navigate, Outlet, useLocation } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, onUnauthorized } from "../lib/api.ts";

export function AuthGate() {
  const qc = useQueryClient();
  const auth = useQuery({ queryKey: ["auth"], queryFn: api.auth, staleTime: 60_000 });
  const signedIn = !!auth.data?.signedIn;
  const setup = useQuery({ queryKey: ["setup"], queryFn: api.setup, enabled: signedIn, staleTime: 60_000 });
  const { pathname } = useLocation();
  useEffect(() => onUnauthorized(() => qc.setQueryData(["auth"], { signedIn: false, firstLogin: false })), [qc]);
  const error = auth.error ?? setup.error;
  if (error)
    return (
      <p role="alert" className="p-6 text-3 text-fail">
        {error.message}
      </p>
    );
  if (!auth.data) return null;
  if (!signedIn) return <Navigate to="/login" replace />;
  if (!setup.data) return null;
  if (!setup.data.done && pathname !== "/setup" && !pathname.startsWith("/settings")) return <Navigate to="/setup" replace />;
  return <Outlet />;
}
