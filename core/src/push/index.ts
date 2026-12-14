// Push notifications, derived from the log: a new post that notifies, a new pending action, and a run that ends off screen show one; a settled action, or opening the task, clears it everywhere.
import { STATE_WORD, type PushState, type PushSubscriptionInput, type TaskEvent, type TaskKind } from "@cortex/shared";
import type { Store } from "../store/index.ts";
import type { Notifier, PushMessage, VapidKeys } from "../ports/notifier.ts";
import type { Vault } from "../vault/index.ts";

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
      title: handover ? "The browser waits for you" : STATE_WORD[e.data.verdict === "ask" ? "waiting" : "staged"],
      body: `${taskTitle || "Untitled"}: ${what}`,
      url: e.data.verdict === "ask" ? `/t/${taskId}${handover ? "?panel=browser" : ""}` : "/",
    };
  }
  if (e.type === "action.settled") return { kind: "clear", tag: `action:${e.data.actionId}` };
  return null;
}

/** A run that ended while its task was off screen: a failure in any task, a reply in a chat (a child reports to its parent, a routine posts to Home). A stopped run says nothing. */
export function runMessage(taskId: string, task: { title: string; kind: TaskKind }, e: Extract<TaskEvent, { type: "run.finished" }>, reply: string): PushMessage | null {
  const tag = `run:${taskId}`;
  const title = task.title || "Untitled";
  if (e.data.status === "error") return { kind: "show", tag, title: `${STATE_WORD.failed} · ${title}`, body: plain(e.data.error ?? "The run failed."), url: `/t/${taskId}` };
  if (e.data.status === "done" && task.kind === "chat") return { kind: "show", tag, title: `${STATE_WORD.done} · ${title}`, body: plain(reply) || "Finished without a reply.", url: `/t/${taskId}` };
  return null;
}

export function createPush(o: { store: Store; vault: Vault; notifier: Notifier; now: () => number }) {
  const { store, notifier } = o;
  let keys: Promise<VapidKeys> | null = null;
  // Open streams per task: a task on some screen needs no push when its run ends.
  const viewers = new Map<string, number>();

  const vapid = (): Promise<VapidKeys> =>
    (keys ??= (async () => {
      const h = store.home();
      if (h.vapid && h.vapidPublic) return { privateJWK: JSON.parse(o.vault.open(h.vapid)), publicKey: h.vapidPublic };
      const k = await notifier.generateKeys();
      store.setHome({ vapid: o.vault.seal(JSON.stringify(k.privateJWK)), vapidPublic: k.publicKey });
      return k;
    })().catch((e) => ((keys = null), Promise.reject(e))));

  /** Sends to every subscribed device; a clear only to devices that were shown the tag, and never to Apple's service, which revokes a subscription whose pushes show nothing. */
  async function deliver(m: PushMessage, o2: { only?: string; except?: string } = {}) {
    const devices = store.pushDevices();
    if (!devices.length) return;
    const k = await vapid();
    await Promise.all(
      devices.map(async (d) => {
        if ((o2.only && d.id !== o2.only) || d.id === o2.except) return;
        if (m.kind === "clear" && (!d.tags.includes(m.tag) || silentForbidden(d.subscription.endpoint))) return;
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
      return { publicKey: (await vapid()).publicKey, subscribed: store.devicePush(deviceId) };
    },
    async subscribe(deviceId: string, s: PushSubscriptionInput) {
      if (!knownPushService(s.endpoint)) throw new BadEndpoint("This browser's push service is not one Cortex sends to.");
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

    /** A screen shows the task until the returned function is called; opening it closes its run notification on every device. */
    viewing(taskId: string): () => void {
      viewers.set(taskId, (viewers.get(taskId) ?? 0) + 1);
      send({ kind: "clear", tag: `run:${taskId}` });
      return () => {
        const n = (viewers.get(taskId) ?? 1) - 1;
        if (n > 0) viewers.set(taskId, n);
        else viewers.delete(taskId);
      };
    },

    /** Turns log events into pushes. */
    listen(): () => void {
      return store.onEvent((taskId, e) => {
        if (e.type === "run.finished") {
          const task = store.task(taskId);
          if (!task || viewers.has(taskId)) return;
          const last = store.events(taskId).findLast((x) => x.type === "message.assistant" && x.data.runId === e.data.runId && !!x.data.text.trim());
          const m = runMessage(taskId, task, e, last?.type === "message.assistant" ? last.data.text : "");
          if (m) send(m);
          return;
        }
        if (e.type !== "post" && e.type !== "tool.gated" && e.type !== "action.settled") return;
        const task = store.task(taskId);
        if (!task) return;
        const action = e.type === "tool.gated" && e.data.actionId ? store.action(e.data.actionId) : null;
        const m = messageFor(taskId, task.title, e, action ?? undefined);
        if (!m) return;
        send(m);
      });
    },
  };
  return push;
}
