import type { EventHandler } from "../types.ts";

// Deliberate no-ops: each event type is registered so the exhaustiveness check passes on purpose.

// Rendered as chat's pending-approval card; the decision (approvalDecided) is what belongs in scrollback.
export const approvalRequested: EventHandler<"approval.requested"> = () => {};

// The status is read from `session.status`; a bubble per transition would duplicate the StatusBadge.
export const sessionStatusChanged: EventHandler<"session.status_changed"> = () => {};

// Fires on every secret read, so a bubble would clutter any run using a secret-backed skill. The Vault page lists usage.
export const secretUsed: EventHandler<"secret.used"> = () => {};

// useSessionEvents already dropped the discarded events when this arrived, so there is nothing left to render.
export const historyTruncated: EventHandler<"history.truncated"> = () => {};
