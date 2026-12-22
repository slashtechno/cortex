// A connection as the Settings page shows it: the row, its tools with what Auto does with each, and its sign-in state, never a credential.
import { toolNameOf, type ConnectionSummary, type LinkState } from "@cortex/shared";
import type { Connection, Store } from "../store/index.ts";
import { alwaysAsks, kindOf } from "../ports/connections.ts";
import type { Access } from "./access.ts";
import type { DeviceSignIns } from "./device.ts";
import { autoGate } from "./tools.ts";

export function createSummary(o: { store: Store; access: Access; device: DeviceSignIns; now: () => number; linked?: (id: string) => LinkState }) {
  const { store, access, device, now } = o;

  function signInSummary(c: Connection): Pick<ConnectionSummary, "headers" | "signedIn" | "clientId" | "device"> {
    const { headers, oauth: s } = access.credentials(c);
    const d = s?.device;
    return {
      headers: Object.keys(headers ?? {}),
      signedIn: !!s?.tokens,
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
    ...signInSummary(c),
    allowHost: c.allowHost,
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
    link: (kindOf(c.url) === "browser" && o.linked?.(c.id)) || null,
  });
}
