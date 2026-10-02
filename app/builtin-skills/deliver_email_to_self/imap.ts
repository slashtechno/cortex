import tls from "node:tls";
import type net from "node:net";

const CONNECT_TIMEOUT_MS = 10_000;
const COMMAND_TIMEOUT_MS = 15_000;

// A raw CR/LF would end the command line early and start a second IMAP command on the wire, so it
// is rejected rather than stripped: no legitimate mailbox name contains one.
export function imapQuote(s: string): string {
  if (/[\r\n]/.test(s)) {
    throw new Error("IMAP argument cannot contain a line break");
  }
  return '"' + s.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

interface Pending {
  tag: string;
  resolve: (l: string[]) => void;
  reject: (e: Error) => void;
  lines: string[];
  timer: ReturnType<typeof setTimeout>;
}

interface Continuation {
  resolve: (l: string) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface ImapOptions {
  host: string;
  port: number;
  /** Opens the socket; defaults to implicit TLS. Tests inject a plain socket. */
  connect?: (cb: () => void) => net.Socket;
}

// Minimal IMAP client: just LOGIN, APPEND and LOGOUT over implicit TLS (no STARTTLS).
export class ImapClient {
  private socket: net.Socket | null = null;
  private buffer = "";
  private tag = 0;
  private pending: Pending[] = [];
  private continuation: Continuation | null = null;
  private closedError: Error | null = null;
  private greetedResolve!: () => void;
  private greetedReject!: (e: Error) => void;
  private greeted = new Promise<void>((res, rej) => {
    this.greetedResolve = res;
    this.greetedReject = rej;
  });
  private sawGreeting = false;

  constructor(private opts: ImapOptions) {
    this.greeted.catch(() => {}); // surfaced through login()'s own await
  }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.socket?.destroy();
        reject(new Error(`IMAP connect to ${this.opts.host}:${this.opts.port} timed out`));
      }, CONNECT_TIMEOUT_MS);
      const onConnected = () => {
        clearTimeout(timer);
        resolve();
      };
      const sock =
        this.opts.connect?.(onConnected) ??
        tls.connect({ host: this.opts.host, port: this.opts.port, servername: this.opts.host }, onConnected);
      sock.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
        this.fail(err);
      });
      sock.on("close", () => this.fail(new Error("IMAP connection closed")));
      sock.setEncoding("utf8");
      sock.on("data", (c: string) => this.onData(c));
      this.socket = sock;
    });
  }

  // Rejects everything in flight so no caller waits out its timeout on a dead socket.
  private fail(err: Error) {
    this.closedError ??= err;
    this.greetedReject(err);
    for (const p of this.pending.splice(0)) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.settleContinuation(err);
  }

  private settleContinuation(err: Error) {
    const c = this.continuation;
    if (!c) return;
    this.continuation = null;
    clearTimeout(c.timer);
    c.reject(err);
  }

  private onData(chunk: string) {
    this.buffer += chunk;
    let idx;
    while ((idx = this.buffer.indexOf("\r\n")) !== -1) {
      const line = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 2);
      this.handleLine(line);
    }
  }

  private handleLine(line: string) {
    if (!this.sawGreeting) {
      // The untagged greeting ("* OK ..." or "* BYE ...") arrives before the server takes commands.
      this.sawGreeting = true;
      this.greetedResolve();
    }
    if (line.startsWith("+")) {
      const c = this.continuation;
      if (c) {
        this.continuation = null;
        clearTimeout(c.timer);
        c.resolve(line);
      }
      return;
    }
    const m = line.match(/^A(\d+) (OK|NO|BAD)(.*)$/);
    if (!m) return;
    const i = this.pending.findIndex((p) => p.tag === "A" + m[1]);
    if (i === -1) return;
    const [p] = this.pending.splice(i, 1);
    clearTimeout(p.timer);
    p.lines.push(line);
    // A tagged reply while APPEND still waits for its "+" means the server refused the command.
    this.settleContinuation(new Error(m[2] === "OK" ? "IMAP server skipped the continuation request" : "IMAP " + m[2] + m[3]));
    if (m[2] === "OK") p.resolve(p.lines);
    else p.reject(new Error("IMAP " + m[2] + m[3]));
  }

  private command(cmd: string): Promise<string[]> {
    return new Promise((resolve, reject) => {
      if (this.closedError) return reject(this.closedError);
      const tag = "A" + ++this.tag;
      const timer = setTimeout(() => {
        const i = this.pending.findIndex((p) => p.tag === tag);
        if (i !== -1) this.pending.splice(i, 1);
        reject(new Error(`IMAP command "${cmd.split(" ")[0]}" timed out waiting for a response`));
      }, COMMAND_TIMEOUT_MS);
      this.pending.push({ tag, resolve, reject, lines: [], timer });
      this.socket!.write(tag + " " + cmd + "\r\n");
    });
  }

  private waitContinuation(): Promise<string> {
    return new Promise((resolve, reject) => {
      if (this.closedError) return reject(this.closedError);
      const timer = setTimeout(() => {
        this.continuation = null;
        reject(new Error("IMAP APPEND timed out waiting for the server to accept the message"));
      }, COMMAND_TIMEOUT_MS);
      this.continuation = { resolve, reject, timer };
    });
  }

  async login(user: string, pass: string) {
    await this.greeted;
    await this.command(`LOGIN ${imapQuote(user)} ${imapQuote(pass)}`);
  }

  async append(mailbox: string, message: string, unread: boolean) {
    const size = Buffer.byteLength(message, "utf8");
    const flags = unread ? "" : " (\\Seen)";
    const done = this.command(`APPEND ${imapQuote(mailbox)}${flags} {${size}}`);
    done.catch(() => {}); // a refusal reaches us through waitContinuation(), not this promise
    await this.waitContinuation();
    this.socket!.write(message + "\r\n");
    await done;
  }

  async logout() {
    try {
      await this.command("LOGOUT");
    } catch {
      // The connection is going away regardless.
    }
    this.socket?.end();
  }
}
