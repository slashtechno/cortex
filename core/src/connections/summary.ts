// A connection as the Settings page shows it: the row, its tools with what Auto does with each, and its sign-in state, never a credential.
import { toolNameOf, type ConnectionSummary, type Grant, type LinkState } from "@cortex/shared";
import type { Connection, Store } from "../store/index.ts";
import { alwaysAsks, kindOf } from "../ports/connections.ts";
import type { Access } from "./access.ts";
import type { DeviceSignIns } from "./device.ts";
import { autoGate } from "./tools.ts";

/** What a connected browser's row adds: whether it is there, and what it may be used for. */
export type Linked = { state: (id: string) => LinkState; grants: (id: string) => Grant[] };

export function createSummary(o: { store: Store; access: Access; device: DeviceSignIns; now: () => number; linked?: Linked }) {
  const { store, access, device, now } = o;

  function oauthSummary(c: Connection): Pick<ConnectionSummary, "clientId" | "device"> {
    const s = c.auth === "oauth" ? access.credentials(c).oauth : undefined;
    const d = s?.device;
    return {
      clientId: s?.clientStatic ? String(s.client?.client_id ?? "") : null,
      device: d
        ? {
            userCode: d.userCode,
            verificationUri: d.verificationUri,
            verificationUriComplete: d.verificationUriComplete ?? null,
            expiresAt: d.expiresAt,
            waiting: device.waiting(c.id) && now() < d.expiresAt,
          }
        : null,
    };
  }

  return (c: Connection): ConnectionSummary => ({
    id: c.id,
    name: c.name,
    kind: kindOf(c.url),
    url: kindOf(c.url) === "browser" ? decodeURIComponent(c.url.slice("browser:".length)) : c.url,
    mailboxes: c.mailboxes,
    addresses: c.addresses,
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
    ...(o.linked && kindOf(c.url) === "browser" ? { link: o.linked.state(c.id), grants: o.linked.grants(c.id) } : { link: null, grants: [] }),
  });
}
