// Push notifications, derived from the log: a scheduled run's reply, a new pending action and a failed run show one; a settled action, or opening the task, clears it everywhere.
import { fromMarkdown } from "mdast-util-from-markdown";
import { toString as textOf } from "mdast-util-to-string";
import { clip, createTurns, isBrowserTool, STATE_WORD, toolSubject, type PushState, type PushSubscriptionInput, type TaskEvent } from "@cortex/shared";
import { runReply, type Store } from "../store/index.ts";
import type { Notifier, PushMessage, PushResult, VapidKeys } from "../ports/notifier.ts";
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

/** Plain text for a notification body, by parsing the Markdown: links keep their text, marks go, code keeps its characters. */
const plain = (md: string) => {
  const blocks = fromMarkdown(md).children.map((b) => textOf(b));
  return clip(blocks.join(" ").split(/\s+/).filter(Boolean).join(" "), BODY);
};

/** A waiting call's tag names its task, so a page can close the notifications of a task that no longer waits. */
const actionTag = (taskId: string, actionId: string) => `action:${taskId}:${actionId}`;

/** The notification a log event starts or ends, if any. Pure, so the tags can be tested. */
export function messageFor(taskId: string, taskTitle: string, e: TaskEvent, tool?: { tool: string; args: Record<string, unknown> }): PushMessage | null {
  if (e.type === "tool.gated" && e.data.actionId && (e.data.verdict === "ask" || e.data.verdict === "stage")) {
    // A hand-over opens straight to the task's browser, in the agent's words.
    const handover = !!tool && isBrowserTool(tool.tool) && tool.args.action === "handover";
    const what = handover ? String(tool.args.reason ?? "Take over the browser").slice(0, 120) : tool ? `${tool.tool} ${clip(toolSubject({ ...tool, target: e.data.target }), 120)}`.trim() : "A call";
    return {
      kind: "show",
      tag: actionTag(taskId, e.data.actionId),
      title: handover ? "The browser waits for you" : STATE_WORD.waiting,
      body: `${taskTitle || "Untitled"}: ${what}`,
      url: `/t/${taskId}${handover && tool.tool === "browser" ? "?panel=browser" : ""}`,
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

  // In order, since each delivery reads the tags the one before it wrote.
  const inOrder = createTurns();
  const deliver = (m: PushMessage, only?: string) => inOrder(() => deliverNow(m, only));

  /** Sends to every subscribed device; a clear only to devices that were shown the tag, and never to Apple's service, which revokes a subscription whose pushes show nothing. */
  async function deliverNow(m: PushMessage, only?: string): Promise<(PushResult | null)[]> {
    const devices = store.pushDevices();
    if (!devices.length) return [];
    const k = await vapid();
    return Promise.all(
      devices.map(async (d): Promise<PushResult | null> => {
        if (only && d.id !== only) return null;
        if (m.kind === "clear" && (!d.tags.includes(m.tag) || silentForbidden(d.subscription.endpoint))) return null;
        const r = await notifier.send(d.subscription, m, k);
        if (r === "gone") {
          console.warn(`core: push service forgot a device's subscription; notifications are off there until it turns them on again`);
          store.setDevicePush(d.id, null);
          return r;
        }
        const tags = m.kind === "show" ? [...d.tags.filter((t) => t !== m.tag), m.tag].slice(-TAGS_KEPT) : d.tags.filter((t) => t !== m.tag);
        store.setDeviceTags(d.id, tags);
        return r;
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
    /** What the push service said to this device's test: a gone subscription has already been forgotten. */
    test: async (deviceId: string): Promise<PushResult> =>
      (await deliver({ kind: "show", tag: "test", title: "Cortex", body: "Notifications work on this device.", url: "/settings/notifications" }, deviceId)).find((r) => r !== null) ?? "gone",

    /** The task was opened: its failure notification closes on every device. */
    opened: (taskId: string) => send({ kind: "clear", tag: `run:${taskId}` }),

    /** The tasks were deleted: their notifications close on every device that can, and no device's list names them. */
    async forget(taskIds: string[]) {
      const ofThem = (tag: string) => taskIds.some((id) => tag === `run:${id}` || tag.startsWith(actionTag(id, "")));
      for (const tag of new Set(store.pushDevices().flatMap((d) => d.tags.filter(ofThem)))) await deliver({ kind: "clear", tag }).catch(() => {});
      for (const d of store.pushDevices())
        if (d.tags.some(ofThem))
          store.setDeviceTags(
            d.id,
            d.tags.filter((t) => !ofThem(t)),
          );
    },

    /** Turns log events into pushes. */
    listen(): () => void {
      const sendUpdate = (taskId: string, scheduleId: string | undefined, text: string) => {
        const w = scheduleId ? store.schedule(scheduleId) : null;
        if (w?.notify) send(updateMessage(taskId, w.title, text));
      };
      /** A child task reads as "Parent / Child", since its own title alone says little on a lock screen. */
      const titleOf = (t: ReturnType<typeof store.task>) => {
        const parent = t?.parentId ? store.task(t.parentId) : null;
        return parent ? `${parent.title || "Untitled"} / ${t!.title || "Untitled"}` : (t?.title ?? "");
      };
      return store.onEvent((taskId, e) => {
        // Most events never notify; only these read the task.
        if (e.type !== "run.finished" && e.type !== "notice" && e.type !== "tool.gated" && e.type !== "action.settled") return;
        const task = store.task(taskId);
        if (e.type === "run.finished") {
          const m = runMessage(taskId, titleOf(task), e);
          if (m) return send(m);
          if (e.data.status !== "done" || store.run(e.data.runId)?.trigger !== "schedule") return;
          const events = store.events(taskId);
          const reply = runReply(events, e.data.runId);
          // The latest schedule notice is the one that started the run.
          const due = events.findLast((x): x is Extract<TaskEvent, { type: "notice" }> => x.type === "notice" && x.data.source === "schedule");
          if (reply) sendUpdate(taskId, due?.data.ref, reply);
          return;
        }
        // A schedule with nothing to do runs no model: its list of matches is the update.
        if (e.type === "notice") {
          if (e.data.schedule && !e.data.schedule.instruction && task?.kind === "scheduled") sendUpdate(taskId, e.data.ref, e.data.text);
          return;
        }
        if (!task) return;
        const action = e.type === "tool.gated" && e.data.actionId ? store.action(e.data.actionId) : null;
        const m = messageFor(taskId, titleOf(task), e, action ?? undefined);
        if (m) send(m);
      });
    },
  };
  return push;
}
