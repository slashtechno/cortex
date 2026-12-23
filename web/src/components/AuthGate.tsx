// Everything behind login: checks the session before the shell opens its stream, and goes to /login on any 401.
// Until a provider and a default model exist, it sends every page but Settings to the first-run setup.
import { useEffect } from "react";
import { Navigate, Outlet, useLocation } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, onUnauthorized } from "../lib/api.ts";
import { FormError } from "./Form.tsx";
import { Loading } from "./Page.tsx";

export function AuthGate() {
  const qc = useQueryClient();
  const auth = useQuery({ queryKey: ["auth"], queryFn: api.auth, staleTime: 60_000 });
  const signedIn = !!auth.data?.signedIn;
  const setup = useQuery({ queryKey: ["setup"], queryFn: api.setup, enabled: signedIn, staleTime: 60_000 });
  const { pathname } = useLocation();
  useEffect(() => onUnauthorized(() => qc.setQueryData(["auth"], { signedIn: false, firstLogin: false })), [qc]);
  const error = auth.error ?? setup.error;
  if (error) return <FormError error={error} className="p-6 text-3" />;
  if (auth.data && !signedIn) return <Navigate to="/login" replace />;
  // Fades in late, so a fast start shows nothing in between.
  if (!auth.data || !setup.data) return <Loading className="flex min-h-[var(--screen)] items-center justify-center transition-opacity delay-500 starting:opacity-0" />;
  if (!setup.data.done && pathname !== "/setup" && !pathname.startsWith("/settings")) return <Navigate to="/setup" replace />;
  return <Outlet />;
}
