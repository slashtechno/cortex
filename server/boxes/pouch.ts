// Talks to a pouch server, the program that makes the boxes: https://github.com/slashtechno/pouch
import { Duplex } from "node:stream";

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
    signal: AbortSignal.timeout(60_000), // stopping a busy box is the slowest of these
  });
  const response = await request.catch((error: Error) => {
    throw new Error(`Cortex cannot reach pouch at ${pouch.url}`, { cause: error });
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

export const addSshKey = (pouch: Pouch, key: string) => call<void>(pouch, "POST", "/ssh-keys", { key });

// ---- boxes ----

const boxPath = (name: string) => `/boxes/${encodeURIComponent(name)}`;

export const listBoxes = (pouch: Pouch) => call<Box[]>(pouch, "GET", "/boxes");
export const getBox = (pouch: Pouch, name: string) => call<Box>(pouch, "GET", boxPath(name));
export const deleteBox = (pouch: Pouch, name: string) => call<void>(pouch, "DELETE", boxPath(name));
export const setBox = (pouch: Pouch, name: string, action: "start" | "stop" | "restart") =>
  call<void>(pouch, "POST", `${boxPath(name)}/${action}`);

export const getInfo = (pouch: Pouch) =>
  call<{ user: { name: string }; app_domain: string }>(pouch, "GET", "/me");

export const exposeApp = (pouch: Pouch, hostname: string, box: string, port: number, visibility: string) =>
  call<App>(pouch, "PUT", `/apps/${encodeURIComponent(hostname)}`, { box, port, visibility });
export const unexposeApp = (pouch: Pouch, hostname: string) =>
  call<void>(pouch, "DELETE", `/apps/${encodeURIComponent(hostname)}`);

/** Makes a box. If the connection drops, look at listBoxes: pouch may still have made it. */
export async function createBox(pouch: Pouch, name: string): Promise<void> {
  const socket = await openSocket(pouch, `${boxPath(name)}/new`);
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  socket.onmessage = (message) => {
    const { error } = JSON.parse(String(message.data));
    if (error) reject(new Error(error));
    else resolve();
  };
  socket.onclose = () => reject(new Error("The connection to pouch was lost while it made the box"));
  await promise.finally(() => socket.close());
}

/** Opens a connection to a box's SSH server. This also starts the box if it is stopped. */
export async function openSsh(pouch: Pouch, name: string): Promise<Duplex> {
  const socket = await openSocket(pouch, `${boxPath(name)}/ssh`);
  // Neither side can flood the other: SSH stops sending when its reader falls behind.
  const stream = new Duplex({
    read() {},
    write(bytes, _encoding, done) {
      socket.send(bytes);
      done();
    },
    destroy(error, done) {
      socket.close();
      done(error);
    },
  });
  socket.onmessage = (message) => stream.push(Buffer.from(message.data));
  socket.onclose = () => stream.push(null);
  return stream;
}

async function openSocket(pouch: Pouch, path: string): Promise<WebSocket> {
  const address = `${pouch.url.replace(/^http/, "ws")}/api${path}`;
  // Node takes headers here; the browser types TypeScript uses do not know that.
  const options = { headers: { authorization: `Bearer ${pouch.token}` } } as unknown as string[];
  const socket = new WebSocket(address, options);
  socket.binaryType = "arraybuffer";
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  socket.onopen = () => resolve();
  socket.onerror = () => reject(new Error("Could not connect to pouch"));
  await promise;
  return socket;
}
