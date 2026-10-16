import { useCallback, useEffect, useRef, useState } from "react";
import { api, extractError } from "../../lib/api.ts";
import type { Policy } from "../shared/policy.tsx";
import type { McpServerEntry, McpToolRow, ToolsState } from "./types.ts";

// What decides whether a server's tool list could differ: reload when any of it changes.
const toolSignature = (s: McpServerEntry, connected: boolean | undefined) =>
  JSON.stringify([s.authMode, s.secrets, s.secretHeaders, connected]);

export function useMcpTools(
  servers: McpServerEntry[] | null,
  oauthStatus: Record<string, boolean>,
  setError: (message: string) => void
) {
  const [toolLists, setToolLists] = useState<Record<string, ToolsState>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const signatures = useRef<Record<string, string>>({});

  // Each fetch makes the server prune stored overrides for tools it no longer declares. A list
  // that is already showing stays on screen while it refreshes.
  const load = useCallback(async (serverId: string) => {
    setToolLists((prev) => (Array.isArray(prev[serverId]) ? prev : { ...prev, [serverId]: "loading" }));
    let next: ToolsState;
    try {
      const res = await api.mcp.servers[":id"].tools.$get({ param: { id: serverId } });
      const body = (await res.json()) as { ok: true; tools: McpToolRow[] } | { ok: false; error: string };
      next = res.ok && body.ok ? body.tools : { error: "error" in body ? body.error : "failed to connect" };
    } catch {
      next = { error: "failed to connect — check your connection" };
    }
    setToolLists((prev) => ({ ...prev, [serverId]: next }));
  }, []);

  // Enabled servers load once up front (so the enabled/total count shows without expanding) and
  // again only when something that changes their tool list does. A checkbox elsewhere on the
  // row never opens a connection.
  useEffect(() => {
    if (!servers) return;
    for (const s of servers) {
      if (!s.enabled) {
        delete signatures.current[s.id];
        continue;
      }
      const sig = toolSignature(s, oauthStatus[s.id]);
      if (signatures.current[s.id] !== sig) {
        signatures.current[s.id] = sig;
        load(s.id);
      }
    }
  }, [servers, oauthStatus, load]);

  function togglePanel(serverId: string) {
    const isOpen = expanded.has(serverId);
    setExpanded((prev) => {
      const next = new Set(prev);
      if (isOpen) next.delete(serverId);
      else next.add(serverId);
      return next;
    });
    if (!isOpen) load(serverId);
  }

  async function applyOverride(serverId: string, call: () => Promise<Response>) {
    setError("");
    try {
      const res = await call();
      if (!res.ok) setError(await extractError(res, "failed to update tools"));
    } catch {
      setError("failed to update tools — check your connection");
    }
    await load(serverId);
  }

  // policy: null clears the tool's own setting, so it follows the service again.
  const setToolPolicy = (serverId: string, toolName: string, policy: Policy | null) =>
    applyOverride(serverId, () =>
      api.mcp.servers[":id"].tools[":toolName"].$patch({ param: { id: serverId, toolName }, json: { policy } })
    );

  // policy: null clears every tool's own setting. One batch PATCH (a single read-modify-write server-side), never one request per tool.
  function setAllToolPolicies(serverId: string, policy: Policy | null) {
    const list = toolLists[serverId];
    if (!Array.isArray(list)) return;
    return applyOverride(serverId, () =>
      api.mcp.servers[":id"].tools.$patch({ param: { id: serverId }, json: { toolNames: list.map((t) => t.name), policy } })
    );
  }

  return { toolLists, expanded, togglePanel, setToolPolicy, setAllToolPolicies };
}
