// One outbound notice, for things that need a person: an approval waiting, a scheduled run that failed for good.
// It goes to the URL in [notifications] and to every browser that turned on push. The text comes from tool names, titles and error messages,
// never from model output. The URL is set by the user in config, so it may be a private address.
import { loadConfig } from "../config/load.ts";
import { sendPush } from "../push/send.ts";

export interface Notice {
  title: string;
  message: string;
  sessionId?: string;
}

const MAX_MESSAGE_CHARS = 300;
const TIMEOUT_MS = 10_000;

const clip = (text: string) => (text.length <= MAX_MESSAGE_CHARS ? text : `${text.slice(0, MAX_MESSAGE_CHARS - 1)}…`);

// Never throws: a failed notice must not fail the run it is about.
async function postWebhook(notice: Notice): Promise<void> {
  try {
    const cfg = (await loadConfig()).notifications;
    if (!cfg?.url) return;
    const base = process.env.CORTEX_PUBLIC_URL?.replace(/\/+$/, "");
    const link = base && notice.sessionId ? `${base}/?session=${notice.sessionId}` : undefined;
    const message = clip(notice.message);
    // "text" posts the message as the body with ntfy-style headers; header values stay ASCII.
    const request: { headers: Record<string, string>; body: string } =
      cfg.format === "json"
        ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: notice.title, message, url: link }) }
        : { headers: { Title: notice.title, ...(link ? { Click: link } : {}) }, body: message };
    const res = await fetch(cfg.url, { method: "POST", ...request, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) console.warn(`Notification to ${new URL(cfg.url).host} failed: HTTP ${res.status}`);
  } catch (err) {
    console.warn(`Notification failed: ${String(err).slice(0, 200)}`);
  }
}

export async function notify(notice: Notice): Promise<void> {
  await Promise.all([
    postWebhook(notice),
    sendPush({ title: notice.title, body: clip(notice.message), url: notice.sessionId ? `/?session=${notice.sessionId}` : "/inbox" }),
  ]);
}
