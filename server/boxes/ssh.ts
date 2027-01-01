// The connection to a box, over SSH. Everything Cortex does in a box goes through it.
import type { Duplex } from "node:stream";
import ssh2, { type ClientChannel, type SFTPWrapper } from "ssh2";
import { getBox, openSsh, type Pouch } from "./pouch.ts";

export type OpenBox = Awaited<ReturnType<typeof connect>>;

export function newSshKey() {
  const { private: secret, public: open } = ssh2.utils.generateKeyPairSync("ed25519");
  return { secret, open };
}

/** Connects to a box. onClose runs once, however the connection ends. */
export async function connect(pouch: Pouch, name: string, secretKey: string, onClose: () => void) {
  const lines: ssh2.Client[] = [];
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    for (const line of lines) line.end();
    onClose();
  };

  let adding: Promise<void> | undefined;
  const addLine = async () => {
    try {
      lines.push(await signIn(pouch, name, secretKey, close));
    } finally {
      adding = undefined;
    }
  };
  await addLine();
  const client = lines[0]!;

  /** Starts a program and hands back its input and output. With a screen, it has one to draw on. */
  async function start(command: string, screen?: { cols: number; rows: number }): Promise<ClientChannel> {
    const options = screen ? { pty: { term: "xterm-256color", ...screen } } : {};
    // The box's SSH server runs 10 programs on one connection and refuses more. Those go on the next.
    for (let index = 0; ; index++) {
      if (!lines[index]) {
        adding ??= addLine();
        await adding;
      }
      try {
        return await new Promise<ClientChannel>((resolve, reject) =>
          lines[index]!.exec(command, options, (error, channel) =>
            error ? reject(error) : resolve(channel),
          ),
        );
      } catch (error) {
        const refused = (error as { reason?: number }).reason !== undefined;
        if (!refused || index === 50) throw error; // a server that refuses everything is not full
      }
    }
  }

  /** Runs a command to its end. */
  async function run(command: string, input = "") {
    const channel = await start(command);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    channel.on("data", (bytes: Buffer) => out.push(bytes));
    channel.stderr.on("data", (bytes: Buffer) => err.push(bytes));
    const ended = new Promise<number | null>((resolve) => channel.on("close", resolve));
    channel.end(input);
    const code = (await ended) ?? null; // null when a signal or a lost connection ended it
    return { code, out: Buffer.concat(out).toString(), err: Buffer.concat(err).toString() };
  }

  /** Lets programs in the box reach Cortex, on the returned port of their own localhost. */
  function listen(onConnection: (stream: Duplex) => void) {
    client.on("tcp connection", (_details, accept) => onConnection(accept()));
    return new Promise<number>((resolve, reject) =>
      client.forwardIn("127.0.0.1", 0, (error, port) => (error ? reject(error) : resolve(port))),
    );
  }

  /** The same on a socket file, which only the box's user can open. */
  function listenOnSocket(path: string, onConnection: (stream: Duplex) => void) {
    client.on("unix connection", (_details, accept) => onConnection(accept()));
    return new Promise<void>((resolve, reject) =>
      client.openssh_forwardInStreamLocal(path, (error) => (error ? reject(error) : resolve())),
    );
  }

  /** Reaches a program in the box that listens on a port of its localhost. */
  const connectTo = (port: number) =>
    new Promise<Duplex>((resolve, reject) =>
      client.forwardOut("127.0.0.1", 0, "127.0.0.1", port, (error, stream) =>
        error ? reject(error) : resolve(stream),
      ),
    );

  let sftp: Promise<SFTPWrapper> | undefined;
  /** The box's files. */
  function files() {
    sftp ??= new Promise((resolve, reject) =>
      client.sftp((error, session) => (error ? reject(error) : resolve(session))),
    );
    return sftp;
  }

  return {
    start,
    run,
    listen,
    listenOnSocket,
    connectTo,
    files,
    close,
    get closed() {
      return closed;
    },
  };
}

/** Opens one SSH connection. onClose runs if it ends later. */
async function signIn(pouch: Pouch, name: string, secretKey: string, onClose: () => void) {
  const box = await getBox(pouch, name);
  const expected = box.ssh_host_key.split(/\s+/)[1];
  const client = new ssh2.Client();
  const ready = Promise.withResolvers<void>();
  client.on("ready", ready.resolve);
  client.on("error", ready.reject); // after "ready" this does nothing, and "close" follows
  client.on("close", () => {
    ready.reject(new Error(`The connection to ${name} closed`));
    onClose();
  });
  client.connect({
    sock: await openSsh(pouch, name),
    username: "dev",
    privateKey: secretKey,
    hostVerifier: (key: Buffer) => key.toString("base64") === expected,
    // A laptop that slept leaves a connection that looks open. Two unanswered checks end it.
    keepaliveInterval: 15_000,
    keepaliveCountMax: 2,
  });
  await ready.promise;
  return client;
}
