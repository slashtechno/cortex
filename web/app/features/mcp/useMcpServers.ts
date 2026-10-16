import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { api, extractError } from "../../lib/api.ts";
import { addSecretRow, removeSecretRow, renameSecretHeader } from "./secretHeaders.ts";
import type { Policy } from "../shared/policy.tsx";
import type { McpServerCtx, McpServerEntry } from "./types.ts";

export interface CallbackNotice {
  ok: boolean;
  text: string;
}

const NETWORK_ERROR = "request failed — check your connection";

export function useMcpServers() {
  const [servers, setServers] = useState<McpServerEntry[] | null>(null);
  const [oauthStatus, setOauthStatus] = useState<Record<string, boolean>>({});
  const [testResults, setTestResults] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [callbackNotice, setCallbackNotice] = useState<CallbackNotice | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  const refreshOauthStatus = useCallback(async (list: McpServerEntry[]) => {
    const oauthServers = list.filter((s) => s.authMode === "oauth" || s.authMode === "github-device");
    const entries = await Promise.all(
      oauthServers.map(async (s) => {
        try {
          const res = await api.mcp.servers[":id"].oauth.status.$get({ param: { id: s.id } });
          const body = (await res.json()) as { connected: boolean };
          return [s.id, res.ok ? body.connected : false] as const;
        } catch {
          return [s.id, false] as const;
        }
      })
    );
    setOauthStatus(Object.fromEntries(entries));
  }, []);

  const refresh = useCallback(async () => {
    try {
      const res = await api.mcp.servers.$get();
      if (!res.ok) return setError(await extractError(res, "failed to load servers"));
      const list: McpServerEntry[] = (await res.json()).servers;
      setServers(list);
      await refreshOauthStatus(list);
    } catch {
      setError("failed to load servers — check your connection");
    }
  }, [refreshOauthStatus]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // The OAuth callback lands here with ?oauth=connected|error&server=...&message=...; keep the
  // result in state and strip the params so a reload doesn't replay it.
  const callbackResult = searchParams.get("oauth");
  useEffect(() => {
    if (!callbackResult) return;
    const server = searchParams.get("server");
    const message = searchParams.get("message");
    setCallbackNotice(
      callbackResult === "connected"
        ? { ok: true, text: `Connected "${server}" via OAuth.` }
        : { ok: false, text: `OAuth connection to "${server}" failed${message ? `: ${message}` : "."}` }
    );
    refresh();
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const key of ["oauth", "server", "message"]) next.delete(key);
      return next;
    });
    // Runs once per callback; searchParams is read only to capture it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callbackResult]);

  async function put(s: McpServerEntry, updates: Partial<Omit<McpServerEntry, "defaultPolicy" | "deferTools">> & { defaultPolicy?: Policy | null; deferTools?: boolean | null }): Promise<void> {
    setError("");
    try {
      const res = await api.mcp.servers[":id"].$put({
        param: { id: s.id },
        json: {
          url: s.url,
          description: s.description,
          secrets: s.secrets,
          secretHeaders: s.secretHeaders,
          authMode: s.authMode,
          defaultPolicy: s.defaultPolicy,
          deferTools: s.deferTools,
          enabled: s.enabled,
          ...updates,
        },
      });
      if (!res.ok) setError(await extractError(res, "failed to update server"));
    } catch {
      setError(NETWORK_ERROR);
    }
    await refresh();
  }

  /** Returns an error message, or null on success. */
  async function addServer(input: { id: string; url: string; description?: string; defaultPolicy?: Policy }) {
    try {
      const { id, ...json } = input;
      const res = await api.mcp.servers[":id"].$put({ param: { id }, json });
      if (!res.ok) return await extractError(res, "failed to save server");
    } catch {
      return NETWORK_ERROR;
    }
    await refresh();
    return null;
  }

  async function removeServer(id: string) {
    setError("");
    try {
      const res = await api.mcp.servers[":id"].$delete({ param: { id } });
      if (!res.ok) setError(await extractError(res, "failed to remove server"));
    } catch {
      setError(NETWORK_ERROR);
    }
    await refresh();
  }

  async function test(serverId: string) {
    const show = (text: string) => setTestResults((r) => ({ ...r, [serverId]: text }));
    show("testing…");
    try {
      const res = await api.mcp.servers[":id"].test.$post({ param: { id: serverId } });
      const body = (await res.json()) as { ok: true; toolCount: number } | { ok: false; error: string } | { error: string };
      show(res.ok && "ok" in body && body.ok ? `connected — ${body.toolCount} tool(s)` : "error" in body ? body.error : "failed");
    } catch {
      show("failed — check your connection");
    }
  }

  const actions: McpServerCtx["actions"] = {
    toggleEnabled: (s) => put(s, { enabled: !s.enabled }),
    setDefaultPolicy: (s, defaultPolicy) => put(s, { defaultPolicy }),
    setDeferTools: (s, deferTools) => put(s, { deferTools }),
    setAuthMode: (s, authMode) => put(s, { authMode }),
    addSecretRow: (s, header, secret) => {
      const update = addSecretRow(s, header, secret);
      if (update) put(s, update);
    },
    renameSecretHeader: (s, secret, header) => put(s, renameSecretHeader(s, secret, header)),
    removeSecretRow: (s, secret) => put(s, removeSecretRow(s, secret)),
    test,
  };

  return {
    servers,
    oauthStatus,
    testResults,
    error,
    setError,
    callbackNotice,
    actions,
    addServer,
    removeServer,
    refreshOauthStatus: () => servers && refreshOauthStatus(servers),
  };
}
