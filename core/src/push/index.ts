// Push notifications, derived from the log: a new post that notifies and a new pending action show one; a settled action clears it everywhere.
import type { PushState, PushSubscriptionInput, TaskEvent } from "@cortex/shared";
import type { Store } from "../store/index.ts";
import type { Notifier, PushMessage, VapidKeys } from "../ports/notifier.ts";
import type { Vault } from "../vault/index.ts";
import type { UrlGuard } from "../net/ssrf.ts";

export class BadEndpoint extends Error {}

// Browsers' push services; core only ever posts to these.
const PUSH_HOSTS = ["fcm.googleapis.com"];
const PUSH_SUFFIXES = [".push.services.mozilla.com", ".push.apple.com", ".notify.windows.com", ".wns.windows.com"];

/** Whether an endpoint is https on a known push service, matched on a dot boundary. */
export function knownPushService(endpoint: string): boolean {
  if (!URL.canParse(endpoint)) return false;
  const u = new URL(endpoint);
  const host = u.hostname.toLowerCase();
  return u.protocol === "https:" && !u.username && !u.password && (PUSH_HOSTS.includes(host) || PUSH_SUFFIXES.some((s) => host.endsWith(s) && host.length > s.length));
}

export type Push = ReturnType<typeof createPush>;

/** Safari's push service requires every push to show a notification. */
const silentForbidden = (endpoint: string) => URL.canParse(endpoint) && new URL(endpoint).hostname.toLowerCase().endsWith(".push.apple.com");

const BODY = 180;
const TAGS_KEPT = 50;

/** Plain text for a notification body: links keep their text, emphasis marks go. */
const plain = (md: string) => {
  const t = md
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`#>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return t.length > BODY ? `${t.slice(0, BODY - 1)}…` : t;
};

const subject = (args: Record<string, unknown>) => String(args.command ?? args.path ?? args.title ?? args.text ?? "").slice(0, 120);

/** The notification a log event starts or ends, if any. Pure, so the tags can be tested. */
export function messageFor(taskId: string, taskTitle: string, e: TaskEvent, tool?: { tool: string; args: Record<string, unknown> }): PushMessage | null {
  if (e.type === "post")
    return e.data.notify
      ? { kind: "show", tag: `post:${taskId}:${e.seq}`, title: `${e.data.label} · ${e.data.title}`, body: plain([e.data.text, ...(e.data.items ?? [])].join("\n")), url: "/" }
      : null;
  if (e.type === "tool.gated" && e.data.actionId && (e.data.verdict === "ask" || e.data.verdict === "stage")) {
    // A hand-over opens straight to the task's browser, in the agent's words.
    const handover = tool?.tool === "browser" && tool.args.action === "handover";
    const what = handover ? String(tool.args.reason ?? "Take over the browser").slice(0, 120) : tool ? `${tool.tool} ${subject(tool.args)}`.trim() : "A call";
    return {
      kind: "show",
      tag: `action:${e.data.actionId}`,
      title: handover ? "The browser waits for you" : e.data.verdict === "ask" ? "Waiting for you" : "Staged for you",
      body: `${taskTitle || "Untitled"}: ${what}`,
      url: e.data.verdict === "ask" ? `/t/${taskId}${handover ? "?panel=browser" : ""}` : "/",
    };
  }
  if (e.type === "action.settled") return { kind: "clear", tag: `action:${e.data.actionId}` };
  return null;
}

export function createPush(o: { store: Store; vault: Vault; notifier: Notifier; guard: UrlGuard; isQuiet: (at: number) => boolean; now: () => number }) {
  const { store, notifier } = o;
  let keys: Promise<VapidKeys> | null = null;

  const vapid = (): Promise<VapidKeys> =>
    (keys ??= (async () => {
      const h = store.home();
      if (h.vapid && h.vapidPublic) return { privateJWK: JSON.parse(o.vault.open(h.vapid)), publicKey: h.vapidPublic };
      const k = await notifier.generateKeys();
      store.setHome({ vapid: o.vault.seal(JSON.stringify(k.privateJWK)), vapidPublic: k.publicKey });
      return k;
    })().catch((e) => ((keys = null), Promise.reject(e))));

  /** A known push service that resolves to public addresses only; checked at subscribe and before each send, since DNS can change. */
  async function checkEndpoint(endpoint: string) {
    if (!knownPushService(endpoint)) throw new BadEndpoint("This browser's push service is not one Cortex sends to.");
    try {
      await o.guard(endpoint);
    } catch (e) {
      throw new BadEndpoint(e instanceof Error ? e.message : String(e));
    }
  }

  /** Sends to every subscribed device; a clear only to devices that were shown the tag, and never to Apple's service, which revokes a subscription whose pushes show nothing. */
  async function deliver(m: PushMessage, o2: { only?: string; except?: string } = {}) {
    const devices = store.pushDevices();
    if (!devices.length) return;
    const k = await vapid();
    await Promise.all(
      devices.map(async (d) => {
        if ((o2.only && d.id !== o2.only) || d.id === o2.except) return;
        if (m.kind === "clear" && (!d.tags.includes(m.tag) || silentForbidden(d.subscription.endpoint))) return;
        try {
          await checkEndpoint(d.subscription.endpoint);
        } catch (e) {
          return console.warn(`core: push skipped: ${e instanceof Error ? e.message : e}`);
        }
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
    async subscribe(deviceId: string, s: PushSubscriptionInput) {
      await checkEndpoint(s.endpoint);
      store.setDevicePush(deviceId, s);
    },
    unsubscribe: (deviceId: string) => store.setDevicePush(deviceId, null),
    test: (deviceId: string) => deliver({ kind: "show", tag: "test", title: "Cortex", body: "Notifications work on this device.", url: "/settings/notifications" }, { only: deviceId }),

    /** Home's posts up to `seq` were seen on one device: their notifications close on the others. */
    async seen(deviceId: string, seq: number) {
      const prefix = `post:${store.homeTask().id}:`;
      const tags = new Set(store.pushDevices().flatMap((d) => d.tags.filter((t) => t.startsWith(prefix) && Number(t.slice(prefix.length)) <= seq)));
      for (const tag of tags) await deliver({ kind: "clear", tag }, { except: deviceId });
    },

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
          // Only the start is kept; what to sum up is read back from the log, so a restart loses nothing.
          if (!store.home().quietHeldSince) store.setHome({ quietHeldSince: e.at });
          return;
        }
        send(m);
      });
    },

    /** When quiet hours end, one notification sums up what they held. */
    async tick() {
      const since = store.home().quietHeldSince;
      if (!since || o.isQuiet(o.now())) return;
      const waiting = store.allPending().filter((a) => a.createdAt >= since).length;
      const posts = store.notifyingPostsSince(since);
      store.setHome({ quietHeldSince: null });
      if (!waiting && !posts) return;
      const parts = [waiting && `${waiting} waiting for you`, posts && `${posts} ${posts === 1 ? "update" : "updates"}`].filter(Boolean);
      await deliver({ kind: "show", tag: "quiet", title: "While quiet", body: parts.join(", "), url: "/" });
    },
  };
  return push;
}
