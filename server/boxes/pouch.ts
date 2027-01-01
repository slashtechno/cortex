// Talks to a pouch server, the program that makes the boxes: https://github.com/slashtechno/pouch
import { once } from "node:events";
import type { Duplex } from "node:stream";
import { createWebSocketStream, WebSocket } from "ws";

export type Pouch = { url: string; token: string };

export type Box = { name: string; owner: string; status: string; ssh_host_key: string; apps: App[] };

/** A program in a box that pouch gives a web address of its own. */
export type App = {
  hostname: string;
  box: string;
  port: number;
  visibility: "private" | "public";
  url: string;
};

/** How long pouch and a box may take to answer. A busy computer is slow, and pouch itself waits two minutes for a box. */
export const patience = 4 * 60_000;

/** A refusal from pouch, in its own words. */
export class PouchError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function call<T>(
  pouch: Pick<Pouch, "url"> & Partial<Pouch>,
  method: string,
  path: string,
  body?: object,
) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (pouch.token) headers.authorization = `Bearer ${pouch.token}`;
  const request = fetch(`${pouch.url}/api${path}`, {
    method,
    headers,
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(patience),
  });
  const response = await request.catch((error: Error) => {
    const problem =
      error.name === "TimeoutError"
        ? `pouch did not answer in ${patience / 60_000} minutes, at ${pouch.url}`
        : `Cortex cannot reach pouch at ${pouch.url}`;
    throw new Error(problem, { cause: error });
  });
  const text = await response.text();
  // A proxy in front of a pouch that restarts answers with these. That is no refusal, and trying again helps.
  if (response.status >= 500 && !errorIn(text)) throw new Error(`pouch is not ready (${response.status})`);
  if (!response.ok)
    throw new PouchError(response.status, errorIn(text) ?? `pouch answered ${response.status}`);
  return (text ? JSON.parse(text) : undefined) as T;
}

function errorIn(text: string): string | undefined {
  try {
    return JSON.parse(text).error;
  } catch {
    return undefined; // a proxy in front of pouch answered, not pouch
  }
}

// ---- signing in ----

/** Asks for a code. The user approves it on pouch's own page, at url. */
export const startLogin = (url: string) =>
  call<{ secret: string; code: string; url: string }>({ url }, "POST", "/login/start", { label: "Cortex" });

export const finishLogin = (url: string, secret: string) =>
  call<{ approved: boolean; token: string }>({ url }, "POST", "/login/finish", { secret });

/** Ends the token, and with it the SSH key that was added with it. */
export const logout = (pouch: Pouch) => call<void>(pouch, "POST", "/logout");

export const addSshKey = (pouch: Pouch, key: string) => call<void>(pouch, "POST", "/ssh-keys", { key });

// ---- boxes ----

const boxPath = (name: string) => `/boxes/${encodeURIComponent(name)}`;

// An admin of pouch may use everybody's boxes. In Cortex everybody has only their own, so the owner is checked here.

export async function listBoxes(pouch: Pouch): Promise<Box[]> {
  const { user } = await getInfo(pouch);
  const boxes = await call<Box[]>(pouch, "GET", "/boxes");
  return boxes.filter(({ owner }) => owner === user.name);
}

export async function getBox(pouch: Pouch, name: string): Promise<Box> {
  const { user } = await getInfo(pouch);
  const box = await call<Box>(pouch, "GET", boxPath(name));
  if (box.owner !== user.name) throw new PouchError(404, `You have no box named ${name}`);
  return box;
}

export async function deleteBox(pouch: Pouch, name: string) {
  await getBox(pouch, name);
  await call<void>(pouch, "DELETE", boxPath(name));
}

export async function setBox(pouch: Pouch, name: string, action: "start" | "stop" | "restart") {
  await getBox(pouch, name);
  await call<void>(pouch, "POST", `${boxPath(name)}/${action}`);
}

export const getInfo = (pouch: Pouch) =>
  call<{ user: { name: string }; app_domain: string }>(pouch, "GET", "/me");

export async function exposeApp(
  pouch: Pouch,
  hostname: string,
  box: string,
  port: number,
  visibility: string,
) {
  await getBox(pouch, box);
  return call<App>(pouch, "PUT", `/apps/${encodeURIComponent(hostname)}`, { box, port, visibility });
}

export async function unexposeApp(pouch: Pouch, hostname: string) {
  const boxes = await listBoxes(pouch);
  const mine = boxes.some(({ apps }) => apps.some((app) => app.hostname === hostname));
  if (!mine) throw new PouchError(404, `You have no app at ${hostname}`);
  await call<void>(pouch, "DELETE", `/apps/${encodeURIComponent(hostname)}`);
}

/** Creates a box. If the connection drops, look at listBoxes: pouch may still have created it. */
export async function createBox(pouch: Pouch, name: string): Promise<void> {
  const socket = await openSocket(pouch, `${boxPath(name)}/new`);
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  socket.on("message", (message) => {
    const { error } = JSON.parse(String(message));
    if (error) reject(new Error(error));
    else resolve();
  });
  socket.on("close", () => reject(new Error("The connection to pouch was lost while it created the box")));
  await promise.finally(() => socket.close());
}

/** Opens a connection to a box's SSH server. This also starts the box if it is stopped. */
export async function openSsh(pouch: Pouch, name: string): Promise<Duplex> {
  const stream = createWebSocketStream(await openSocket(pouch, `${boxPath(name)}/ssh`));
  // When pouch hangs up, this only ends, and the SSH library waits for "close" to give up the connection.
  return stream.on("end", () => stream.destroy());
}

async function openSocket(pouch: Pouch, path: string): Promise<WebSocket> {
  const address = `${pouch.url.replace(/^http/, "ws")}/api${path}`;
  const socket = new WebSocket(address, {
    headers: { authorization: `Bearer ${pouch.token}` },
    handshakeTimeout: patience,
  });
  await once(socket, "open").catch((cause) => {
    throw new Error(`Cortex cannot connect to pouch at ${pouch.url} (${cause.message || cause.code})`, {
      cause,
    });
  });
  socket.on("error", () => {}); // "close" follows, which everybody listens to
  return socket;
}
