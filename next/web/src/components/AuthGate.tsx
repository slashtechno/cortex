// Everything behind login: checks the session before the shell opens its stream, and goes to /login on any 401.
import { useEffect } from "react";
import { Navigate, Outlet } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, onUnauthorized } from "../lib/api.ts";

export function AuthGate() {
  const qc = useQueryClient();
  const auth = useQuery({ queryKey: ["auth"], queryFn: api.auth, staleTime: 60_000 });
  useEffect(() => onUnauthorized(() => qc.setQueryData(["auth"], { signedIn: false, firstLogin: false })), [qc]);
  if (auth.error) return <p role="alert" className="p-6 text-3 text-fail">{auth.error.message}</p>;
  if (!auth.data) return null;
  return auth.data.signedIn ? <Outlet /> : <Navigate to="/login" replace />;
}
