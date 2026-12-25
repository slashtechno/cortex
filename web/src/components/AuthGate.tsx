// Everything behind login: checks the session before the shell opens its stream, and goes to /login on any 401.
// Until a provider and a default model exist, it sends every page but Settings to the first-run setup.
import { useEffect } from "react";
import { Navigate, Outlet, useLocation } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, onUnauthorized } from "../lib/api.ts";
import { untilAnswered } from "../lib/queries.ts";
import { LoadState } from "./Page.tsx";

export function AuthGate() {
  const qc = useQueryClient();
  const auth = useQuery({ queryKey: ["auth"], queryFn: api.auth, staleTime: 60_000, refetchInterval: untilAnswered });
  const signedIn = !!auth.data?.signedIn;
  const setup = useQuery({ queryKey: ["setup"], queryFn: api.setup, enabled: signedIn, staleTime: 60_000, refetchInterval: untilAnswered });
  const { pathname, search, hash } = useLocation();
  useEffect(() => onUnauthorized(() => qc.setQueryData(["auth"], { signedIn: false, firstLogin: false })), [qc]);
  if (auth.data && !signedIn) return <Navigate to="/login" replace state={{ from: pathname + search + hash }} />;
  // Fades in late, so a fast start shows nothing in between.
  if (!auth.data || !setup.data)
    return <LoadState of={auth.data ? setup : auth} className="flex min-h-[var(--screen)] items-center justify-center p-6 transition-opacity delay-500 starting:opacity-0" />;
  if (!setup.data.done && pathname !== "/setup" && !pathname.startsWith("/settings")) return <Navigate to="/setup" replace />;
  return <Outlet />;
}
