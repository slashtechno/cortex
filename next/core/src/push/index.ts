// Push notifications, derived from the log: a new post that notifies and a new pending action show one; a settled action clears it everywhere.
import type { PushState, PushSubscriptionInput, TaskEvent } from "@cortex/shared";
import type { Store } from "../store/index.ts";
import type { Notifier, PushMessage, VapidKeys } from "../ports/notifier.ts";
import type { Vault } from "../vault/index.ts";

export type Push = ReturnType<typeof createPush>;

const BODY = 180;
const TAGS_KEPT = 50;

/** Plain text for a notification body: links keep their text, emphasis marks go. */
const plain = (md: string) => {
  const t = md.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`#>]+/g, "").replace(/\s+/g, " ").trim();
  return t.length > BODY ? `${t.slice(0, BODY - 1)}…` : t;
};

const subject = (args: Record<string, unknown>) => String(args.command ?? args.path ?? args.title ?? args.text ?? "").slice(0, 120);

/** The notification a log event starts or ends, if any. Pure, so the tags can be tested. */
export function messageFor(taskId: string, taskTitle: string, e: TaskEvent, tool?: { tool: string; args: Record<string, unknown> }): PushMessage | null {
  if (e.type === "post") return e.data.notify ? { kind: "show", tag: `post:${taskId}:${e.seq}`, title: `${e.data.label} · ${e.data.title}`, body: plain(e.data.text), url: "/" } : null;
  if (e.type === "tool.gated" && e.data.actionId && (e.data.verdict === "ask" || e.data.verdict === "stage")) {
    const what = tool ? `${tool.tool} ${subject(tool.args)}`.trim() : "A call";
    return { kind: "show", tag: `action:${e.data.actionId}`, title: e.data.verdict === "ask" ? "Waiting for you" : "Staged for you", body: `${taskTitle || "Untitled"}: ${what}`, url: e.data.verdict === "ask" ? `/t/${taskId}` : "/" };
  }
  if (e.type === "action.settled") return { kind: "clear", tag: `action:${e.data.actionId}` };
  return null;
}

export function createPush(o: { store: Store; vault: Vault; notifier: Notifier; isQuiet: (at: number) => boolean; now: () => number }) {
  const { store, notifier } = o;
  let keys: Promise<VapidKeys> | null = null;
  // Held while quiet: what to sum up when quiet hours end.
  const held = { posts: 0, actions: new Set<string>() };

  const vapid = (): Promise<VapidKeys> =>
    (keys ??= (async () => {
      const h = store.home();
      if (h.vapid && h.vapidPublic) return { privateJWK: JSON.parse(o.vault.open(h.vapid)), publicKey: h.vapidPublic };
      const k = await notifier.generateKeys();
      store.setHome({ vapid: o.vault.seal(JSON.stringify(k.privateJWK)), vapidPublic: k.publicKey });
      return k;
    })().catch((e) => ((keys = null), Promise.reject(e))));

  /** Sends to every subscribed device; a clear only to devices that were shown the tag. */
  async function deliver(m: PushMessage, only?: string) {
    const devices = store.pushDevices();
    if (!devices.length) return;
    const k = await vapid();
    await Promise.all(
      devices.map(async (d) => {
        if (only && d.id !== only) return;
        if (m.kind === "clear" && !d.tags.includes(m.tag)) return;
        const r = await notifier.send(d.subscription, m, k);
        if (r === "gone") return store.setDevicePush(d.id, null);
        const tags = m.kind === "show" ? [...d.tags.filter((t) => t !== m.tag), m.tag].slice(-TAGS_KEPT) : d.tags.filter((t) => t !== m.tag);
        store.setDeviceTags(d.id, tags);
      }),
    );
  }

  const send = (m: PushMessage) => void deliver(m).catch((e) => console.error(`core: push failed: ${e instanceof Error ? e.message : e}`));

  const push = {
    async state(deviceId: string): Promise<PushState> {
      return { publicKey: (await vapid()).publicKey, subscribed: store.devicePush(deviceId), quiet: null, timeZone: null };
    },
    subscribe: (deviceId: string, s: PushSubscriptionInput) => store.setDevicePush(deviceId, s),
    unsubscribe: (deviceId: string) => store.setDevicePush(deviceId, null),
    test: (deviceId: string) => deliver({ kind: "show", tag: "test", title: "Cortex", body: "Notifications work on this device.", url: "/settings/notifications" }, deviceId),

    /** Turns log events into pushes. Quiet hours hold shows; clears always go, so nothing stale stays on a lock screen. */
    listen(): () => void {
      return store.onEvent((taskId, e) => {
        if (e.type !== "post" && e.type !== "tool.gated" && e.type !== "action.settled") return;
        const task = store.task(taskId);
        if (!task) return;
        const action = e.type === "tool.gated" && e.data.actionId ? store.action(e.data.actionId) : null;
        const m = messageFor(taskId, task.title, e, action ?? undefined);
        if (!m) return;
        if (m.kind === "show" && o.isQuiet(o.now())) {
          if (e.type === "post") held.posts++;
          else if (action) held.actions.add(action.id);
          return;
        }
        send(m);
      });
    },

    /** When quiet hours end, one notification sums up what they held. */
    async tick() {
      if ((!held.posts && !held.actions.size) || o.isQuiet(o.now())) return;
      const pending = new Set(store.allPending().map((a) => a.id));
      const waiting = [...held.actions].filter((id) => pending.has(id)).length;
      const posts = held.posts;
      held.posts = 0;
      held.actions.clear();
      if (!waiting && !posts) return;
      const parts = [waiting && `${waiting} waiting for you`, posts && `${posts} ${posts === 1 ? "update" : "updates"}`].filter(Boolean);
      await deliver({ kind: "show", tag: "quiet", title: "While quiet", body: parts.join(", "), url: "/" });
    },
  };
  return push;
}
