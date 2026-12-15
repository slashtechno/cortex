// Push notifications, derived from the log: a scheduled run's reply, a new pending action and a failed run show one; a settled action, or opening the task, clears it everywhere.
import { STATE_WORD, type PushState, type PushSubscriptionInput, type TaskEvent } from "@cortex/shared";
import { runReply, type Store } from "../store/index.ts";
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

/** A waiting call's tag names its task, so a page can close the notifications of a task that no longer waits. */
const actionTag = (taskId: string, actionId: string) => `action:${taskId}:${actionId}`;

const subject = (args: Record<string, unknown>) => String(args.command ?? args.path ?? args.title ?? args.text ?? "").slice(0, 120);

/** The notification a log event starts or ends, if any. Pure, so the tags can be tested. */
export function messageFor(taskId: string, taskTitle: string, e: TaskEvent, tool?: { tool: string; args: Record<string, unknown> }): PushMessage | null {
  if (e.type === "tool.gated" && e.data.actionId && (e.data.verdict === "ask" || e.data.verdict === "stage")) {
    // A hand-over opens straight to the task's browser, in the agent's words.
    const handover = tool?.tool === "browser" && tool.args.action === "handover";
    const what = handover ? String(tool.args.reason ?? "Take over the browser").slice(0, 120) : tool ? `${tool.tool} ${subject(tool.args)}`.trim() : "A call";
    return {
      kind: "show",
      tag: actionTag(taskId, e.data.actionId),
      title: handover ? "The browser waits for you" : STATE_WORD[e.data.verdict === "ask" ? "waiting" : "staged"],
      body: `${taskTitle || "Untitled"}: ${what}`,
      url: `/t/${taskId}${handover ? "?panel=browser" : ""}`,
    };
  }
  if (e.type === "action.settled") return { kind: "clear", tag: actionTag(taskId, e.data.actionId) };
  return null;
}

/** A failed run, in any task: unattended work fails where no one is looking. */
export function runMessage(taskId: string, title: string, e: Extract<TaskEvent, { type: "run.finished" }>): PushMessage | null {
  return e.data.status === "error"
    ? { kind: "show", tag: `run:${taskId}`, title: `${STATE_WORD.failed} · ${title || "Untitled"}`, body: plain(e.data.error ?? "The run failed."), url: `/t/${taskId}` }
    : null;
}

/** What a schedule found or said, under the run's tag, so opening the task closes it like a failure. */
export const updateMessage = (taskId: string, title: string, text: string): PushMessage => ({ kind: "show", tag: `run:${taskId}`, title: title || "Untitled", body: plain(text), url: `/t/${taskId}` });

export function createPush(o: { store: Store; vault: Vault; notifier: Notifier; now: () => number }) {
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

    /** The task was opened: its failure notification closes on every device. */
    opened: (taskId: string) => send({ kind: "clear", tag: `run:${taskId}` }),

    /** Turns log events into pushes. */
    listen(): () => void {
      /** The schedule that started a run in this task: the latest schedule notice before it, if its schedule still notifies. */
      const notifying = (taskId: string, beforeSeq: number) => {
        const n = store.events(taskId).findLast((x) => x.seq < beforeSeq && x.type === "notice" && x.data.source === "schedule");
        const w = n?.type === "notice" && n.data.ref ? store.schedule(n.data.ref) : null;
        return w?.notify ? w : null;
      };
      return store.onEvent((taskId, e) => {
        const task = store.task(taskId);
        if (e.type === "run.finished") {
          const m = runMessage(taskId, task?.title ?? "", e);
          if (m) return send(m);
          const reply = e.data.status === "done" && store.run(e.data.runId)?.trigger === "schedule" ? runReply(store.events(taskId), e.data.runId) : null;
          const w = reply && notifying(taskId, e.seq);
          if (w && reply) send(updateMessage(taskId, w.title, reply));
          return;
        }
        // A watch with nothing to do runs no model: its list of matches is the update.
        if (e.type === "notice" && e.data.schedule && !e.data.schedule.instruction && task?.kind === "scheduled") {
          const w = notifying(taskId, e.seq + 1);
          if (w) send(updateMessage(taskId, w.title, e.data.text));
          return;
        }
        if (e.type !== "tool.gated" && e.type !== "action.settled") return;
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
