// The open connections to boxes: one for each, made on first use and shared by everything.
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { getSetting, setSetting } from "../db.ts";
import { ConnectionLost } from "../engines/engine.ts";
import { boxesInUse } from "../sessions/store.ts";
import { zoneOf } from "../time.ts";
import { gitEnv, lendGitKey } from "./git.ts";
import { addSshKey, getBox, listBoxes, logout, type Pouch, PouchError } from "./pouch.ts";
import { commandSetup } from "./scripts.ts";
import { connect, newSshKey, type OpenBox } from "./ssh.ts";
import { recognize } from "./store.ts";

export type LiveBox = OpenBox & {
  name: string;
  /** Where programs in the box reach boxServer, on their own localhost. */
  port: number;
  /** Variables for every agent and terminal started now. */
  env(): Record<string, string>;
};

/** Answers programs in boxes. It listens on no port of this computer; see tools/gateway.ts. */
export const boxServer = createServer();

const open = new Map<string, Promise<LiveBox>>();

/** Which box a request comes from, when it is the box's own and not a session's. */
const tokens = new Map<string, { userId: string; name: string }>();
export const boxForToken = (token: string) => tokens.get(token);

export function openBox(userId: string, name: string): Promise<LiveBox> {
  const key = `${userId}/${name}`;
  const existing = open.get(key);
  if (existing) return existing;
  const forget = () => {
    if (open.get(key) === opening) open.delete(key);
  };
  const opening = dialBox(userId, name, forget);
  open.set(key, opening);
  opening.catch(forget);
  return opening;
}

async function dialBox(userId: string, name: string, onClose: () => void): Promise<LiveBox> {
  const token = randomUUID();
  const closed = () => {
    tokens.delete(token);
    onClose();
  };
  const pouch = currentPouch(userId);
  const { secret } = getSetting<{ secret: string }>(userId, "sshKey")!;
  let connection: OpenBox | undefined;
  try {
    const box = await getBox(pouch, name);
    // What was to be done is about the box that had this name before.
    if (!recognize(userId, name, box.ssh_host_key)) throw new Error(`${name} is a new box now`);
    connection = await connect(pouch, box, secret, closed);
    const port = await connection.listen((stream) => boxServer.emit("connection", stream));
    const socket = await lendGitKey(userId, name, connection);
    tokens.set(token, { userId, name });
    const { code, err } = await connection.run(commandSetup(port, token));
    if (code !== 0) throw new Error(`Could not set up Cortex in ${name}: ${err.trim()}`);
    // Kept as one object, because "closed" changes.
    return Object.assign(connection, {
      name,
      port,
      env: () => ({ TZ: zoneOf(userId), ...gitEnv(userId, name, socket) }),
    });
  } catch (error) {
    connection?.close();
    if (error instanceof PouchError) throw error; // pouch answered, so trying again will not help
    throw new ConnectionLost((error as Error).message);
  }
}

export const isOpen = (userId: string, name: string) => open.has(`${userId}/${name}`);

/** Connects to those of a user's boxes that are running, without starting any. */
export async function openRunning(userId: string, names: string[]): Promise<LiveBox[]> {
  const boxes = await listBoxes(currentPouch(userId));
  const running = boxes.filter(({ name, status }) => status === "running" && names.includes(name));
  const opened = await Promise.allSettled(running.map(({ name }) => openBox(userId, name)));
  return opened.filter((result) => result.status === "fulfilled").map(({ value }) => value);
}

/** Keeps Cortex connected to the boxes that have sessions, so that git can sign and "cortex" works whenever the box runs. */
export function stayConnected() {
  const asking = new Set<string>(); // users whose pouch has not answered yet: asking again would make it slower
  const connect = () => {
    for (const [userId, boxes] of boxesInUse()) {
      const missing = boxes.filter((box) => !isOpen(userId, box));
      if (missing.length === 0 || asking.has(userId)) continue;
      asking.add(userId);
      // A failure is tried again soon. Whatever needs the box in the meantime says itself what is wrong.
      openRunning(userId, missing)
        .catch(() => {})
        .finally(() => asking.delete(userId));
    }
  };
  connect();
  setInterval(connect, 20_000);
}

/** Checks that sessions can move to a box, and returns all there are. */
export async function checkTarget(userId: string, from: string, to: string) {
  const boxes = await listBoxes(currentPouch(userId));
  const target = boxes.find(({ name }) => name === to);
  if (!target || to === from) throw new Error("Choose another box");
  recognize(userId, to, target.ssh_host_key); // now, or those of an earlier box of that name would mix with these
  return boxes;
}

export function currentPouch(userId: string): Pouch {
  const pouch = getSetting<Pouch>(userId, "pouch");
  if (!pouch) throw new Error("Connect Cortex to pouch first");
  return pouch;
}

/** Starts using a pouch server, with a new SSH key for its boxes. */
export async function usePouch(userId: string, pouch: Pouch) {
  const key = newSshKey();
  await addSshKey(pouch, key.open);
  leavePouch(userId);
  setSetting(userId, "pouch", pouch);
  setSetting(userId, "sshKey", key);
}

/** Signs out of the pouch server, and closes the connections to its boxes. A server that is gone is not waited for. */
export function leavePouch(userId: string) {
  const pouch = getSetting<Pouch>(userId, "pouch");
  if (!pouch) return;
  for (const [key, box] of open) {
    if (!key.startsWith(`${userId}/`)) continue;
    open.delete(key);
    box.then((connection) => connection.close()).catch(() => {});
  }
  logout(pouch).catch((error) => console.error("Signing out of pouch:", error.message));
}
