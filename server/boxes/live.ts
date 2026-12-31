// The open connections to boxes: one for each, made on first use and shared by everything.
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { getSetting, setSetting } from "../db.ts";
import { ConnectionLost } from "../engines/engine.ts";
import { commandSetup } from "./command.ts";
import { type Connection, connect, newSshKey } from "./connection.ts";
import { gitEnv, lendGitKey } from "./git.ts";
import { addSshKey, listBoxes, type Pouch, PouchError } from "./pouch.ts";

export type LiveBox = Connection & {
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
  try {
    const { secret } = getSetting<{ secret: string }>(userId, "sshKey")!;
    const connection = await connect(currentPouch(userId), name, secret, closed);
    const port = await connection.listen((stream) => boxServer.emit("connection", stream));
    const socket = await lendGitKey(userId, connection);
    tokens.set(token, { userId, name });
    const { command, input } = commandSetup(port, token);
    await connection.run(command, input);
    // Kept as one object, because "closed" changes.
    return Object.assign(connection, { name, port, env: () => gitEnv(userId, socket) });
  } catch (error) {
    if (error instanceof PouchError) throw error; // pouch answered, so trying again will not help
    throw new ConnectionLost((error as Error).message);
  }
}

/** Connects to those of a user's boxes that are running, without starting any. */
export async function openRunning(userId: string, names: string[]): Promise<LiveBox[]> {
  const boxes = await listBoxes(currentPouch(userId));
  const running = boxes.filter(({ name, status }) => status === "running" && names.includes(name));
  const opened = await Promise.allSettled(running.map(({ name }) => openBox(userId, name)));
  return opened.filter((result) => result.status === "fulfilled").map(({ value }) => value);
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
  setSetting(userId, "pouch", pouch);
  setSetting(userId, "sshKey", key);
  for (const [key, box] of open) {
    if (!key.startsWith(`${userId}/`)) continue;
    open.delete(key);
    box.then((connection) => connection.close()).catch(() => {});
  }
}
