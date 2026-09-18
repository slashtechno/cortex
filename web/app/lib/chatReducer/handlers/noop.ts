import type { EventHandler } from "../types.ts";

// approval.requested: rendered as chat.tsx's separate pendingApproval card (derived straight
// from the event log, not routed through this reducer), never as a transcript bubble — the
// approval decision is what belongs in scrollback (see approvalDecided.ts), not the ask itself
// re-appearing as history once resolved.
export const approvalRequested: EventHandler = () => {};

// session.status_changed: the session's current status is read directly off `session.status`
// (chat.tsx) wherever it's needed; replaying every transition as a bubble would duplicate the
// StatusBadge/StatusLine for no reader benefit. Kept as an explicit no-op, not an omission, so
// the exhaustiveness check in registry.test.ts passes deliberately rather than by accident.
export const sessionStatusChanged: EventHandler = () => {};

// secret.used: fires on every successful getSecret()/getOptionalSecret() resolution — often
// enough (any skill doing routine work) that rendering it as a transcript bubble would clutter
// every run using a secret-backed skill. The real surface for this event is the Vault page's
// per-key "used by" list (routes/vault.tsx), not the chat transcript, so this is a deliberate
// no-op here rather than an omission.
export const secretUsed: EventHandler = () => {};
