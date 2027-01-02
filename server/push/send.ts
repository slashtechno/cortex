// Tells the user's devices about a session that needs them or has finished, unless they are looking at it.
import { generateVAPIDKeys, type PushSubscription, sendNotification, WebPushError } from "web-push";
import { hashToken } from "../auth/users.ts";
import { changes } from "../changes.ts";
import { db, getSetting, setSetting } from "../db.ts";
import { listSessions, type Session } from "../sessions/store.ts";

type Keys = { publicKey: string; privateKey: string };

/** What a browser has to know to accept notifications from this Cortex. */
export function pushKeys(userId: string): Keys {
  const saved = getSetting<Keys>(userId, "pushKeys");
  if (saved) return saved;
  const keys = generateVAPIDKeys();
  setSetting(userId, "pushKeys", keys);
  return keys;
}

/** Kept with the browser's sign-in, so that signing out also ends its notifications. */
export const setPush = (token: string, subscription: PushSubscription | null) =>
  db
    .prepare("UPDATE tokens SET push = ? WHERE hash = ?")
    .run(subscription && JSON.stringify(subscription), hashToken(token));

export const hasPush = (token: string) =>
  db.prepare("SELECT 1 FROM tokens WHERE hash = ? AND push IS NOT NULL").get(hashToken(token)) !== undefined;

const aMoment = 3000; // an open page marks what it shows as seen within this time

/** Watches every session. What was told is remembered as long as it stays true. */
export function startPush() {
  const told = new Map<string, string>();
  const timers = new Map<string, NodeJS.Timeout>();
  const newsOf = ({ seen, waiting, state, failed }: Session) => {
    if (seen) return "";
    if (waiting) return "Needs you";
    return state === "working" ? "" : failed ? "Stopped by a problem" : "New result";
  };

  const look = (userId: string) => {
    timers.delete(userId);
    for (const session of listSessions(userId)) {
      const news = newsOf(session);
      if (news && told.get(session.id) !== news) sendPush(userId, session, news);
      if (news) told.set(session.id, news);
      else told.delete(session.id);
    }
  };
  // What is unseen from before a restart was told then.
  for (const { id } of db.prepare("SELECT id FROM users").all() as { id: string }[])
    for (const session of listSessions(id)) if (newsOf(session)) told.set(session.id, newsOf(session));

  changes.on("change", (userId, change) => {
    if (!("list" in change) || change.list !== "sessions" || timers.has(userId)) return;
    timers.set(userId, setTimeout(look, aMoment, userId));
  });
}

async function sendPush(userId: string, session: Session, news: string) {
  const devices = db
    .prepare("SELECT hash, push FROM tokens WHERE user_id = ? AND push IS NOT NULL AND expires_at > ?")
    .all(userId, Date.now()) as { hash: string; push: string }[];
  if (devices.length === 0) return;
  const message = JSON.stringify({
    title: session.title,
    body: news,
    url: `/session/${session.id}`,
    tag: session.id,
  });
  const keys = pushKeys(userId);
  await Promise.all(
    devices.map(async ({ hash, push }) => {
      try {
        await sendNotification(JSON.parse(push), message, {
          vapidDetails: { subject: "https://example.com/cortex", ...keys },
          TTL: 24 * 60 * 60,
        });
      } catch (error) {
        // 404 and 410 mean that the browser has turned them off or is gone.
        const gone = error instanceof WebPushError && [404, 410].includes(error.statusCode);
        if (gone) db.prepare("UPDATE tokens SET push = NULL WHERE hash = ?").run(hash);
        else console.error(`Notification not sent: ${(error as Error).message}`);
      }
    }),
  );
}
