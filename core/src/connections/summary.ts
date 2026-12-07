// A connection as the Settings page shows it: the row, its tools with what Auto does with each, and its sign-in state, never a credential.
import type { ConnectionSummary } from "@cortex/shared";
import type { Connection, Store } from "../store/index.ts";
import { alwaysAsks, kindOf } from "../ports/connections.ts";
import type { Access } from "./access.ts";
import { autoGate, toolNameOf } from "./tools.ts";

export function createSummary(o: { store: Store; access: Access }) {
  const { store, access } = o;

  function oauthSummary(c: Connection): Pick<ConnectionSummary, "clientId"> {
    const s = c.auth === "oauth" ? access.credentials(c).oauth : undefined;
    return { clientId: s?.clientStatic ? String(s.client?.client_id ?? "") : null };
  }

  return (c: Connection): ConnectionSummary => ({
    id: c.id,
    name: c.name,
    kind: kindOf(c.url),
    url: c.url,
    mailboxes: c.mailboxes,
    ...oauthSummary(c),
    allowHost: c.allowHost,
    auth: c.auth,
    header: c.header,
    hasCredentials: !!c.credentials,
    status: c.status,
    error: c.error,
    listedAt: c.listedAt,
    tools: store.connectionTools(c.id).map((t) => ({
      name: t.name,
      toolName: toolNameOf(c.name, t.name),
      description: t.description,
      readOnly: t.readOnly,
      destructive: t.destructive,
      openWorld: t.openWorld,
      policy: t.policy,
      gate: autoGate(t, alwaysAsks(c.url, t.name)),
    })),
    projectIds: store.connectionProjects(c.id),
  });
}
