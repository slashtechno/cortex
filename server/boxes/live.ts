// The open connections to boxes: one for each, made on first use and shared by everything.
import { createServer } from "node:http";
import { getSetting, setSetting } from "../db.ts";
import { ConnectionLost } from "../engines/engine.ts";
import { type Connection, connect, newSshKey } from "./connection.ts";
import { gitEnv, lendGitKey } from "./git.ts";
import { addSshKey, type Pouch, PouchError } from "./pouch.ts";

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
  try {
    const { secret } = getSetting<{ secret: string }>(userId, "sshKey")!;
    const connection = await connect(currentPouch(userId), name, secret, onClose);
    const port = await connection.listen((stream) => boxServer.emit("connection", stream));
    const socket = await lendGitKey(userId, connection);
    // Kept as one object, because "closed" changes.
    return Object.assign(connection, { name, port, env: () => gitEnv(userId, socket) });
  } catch (error) {
    if (error instanceof PouchError) throw error; // pouch answered, so trying again will not help
    throw new ConnectionLost((error as Error).message);
  }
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
