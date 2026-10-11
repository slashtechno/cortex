// One PTY per session, backing the human-facing terminal. Uses Bun.Terminal, not node-pty: node-pty's
// onData never fires under Bun on Linux.
//
// The PTY outlives any one WebSocket: a dropped connection reattaches to the same running shell, and
// several attached sockets share it (all see the same output and can type into it).
import type { WSContext } from "hono/ws";

interface TerminalSession {
  terminal: Bun.Terminal;
  proc: Bun.Subprocess;
  // Bounded replay for a (re)attaching socket. In-memory only; gone when the container restarts.
  buffer: Uint8Array<ArrayBuffer>;
  // Keyed by the underlying socket: hono hands each event a new WSContext wrapper.
  attached: Map<unknown, WSContext>;
  idleTimer?: Timer;
}

const MAX_BUFFER_BYTES = 64 * 1024;
// How long a PTY with no attached socket survives; overridable so tests need not wait 90s.
const idleReleaseMs = () => Number(process.env.EXEC_TERMINAL_IDLE_MS) || 90_000;

const sessions = new Map<string, TerminalSession>();

function appendBuffer(session: TerminalSession, chunk: Uint8Array): void {
  const combined = new Uint8Array(session.buffer.length + chunk.length);
  combined.set(session.buffer, 0);
  combined.set(chunk, session.buffer.length);
  session.buffer = combined.length > MAX_BUFFER_BYTES ? combined.slice(combined.length - MAX_BUFFER_BYTES) : combined;
}

function broadcast(session: TerminalSession, chunk: Uint8Array): void {
  appendBuffer(session, chunk);
  const frame = new Uint8Array(chunk); // a plain-ArrayBuffer copy, which WebSocket.send accepts
  for (const ws of session.attached.values()) {
    if (ws.readyState === 1) ws.send(frame);
  }
}

function teardown(sessionId: string, only?: TerminalSession): void {
  const session = sessions.get(sessionId);
  if (!session || (only && session !== only)) return;
  sessions.delete(sessionId);
  clearTimeout(session.idleTimer);
  for (const ws of session.attached.values()) ws.close(1001, "terminal closed");
  session.terminal.close();
}

interface TerminalSpawnOptions {
  cwd: string;
  cols: number;
  rows: number;
  env?: Record<string, string>;
}

// Returns the running session if there is one, so a reconnect keeps the shell's cwd and env.
export function getOrCreateTerminal(sessionId: string, opts: TerminalSpawnOptions): TerminalSession {
  const existing = sessions.get(sessionId);
  if (existing) return existing;

  const session: TerminalSession = {
    terminal: undefined as unknown as Bun.Terminal,
    proc: undefined as unknown as Bun.Subprocess,
    buffer: new Uint8Array(0),
    attached: new Map(),
  };
  const terminal = new Bun.Terminal({
    cols: opts.cols,
    rows: opts.rows,
    name: "xterm-256color",
    data: (_term, data) => broadcast(session, data),
    exit: () => teardown(sessionId),
  });
  // setsid --ctty makes the PTY the shell's controlling terminal; without it bash warns about job control on start. macOS has no setsid.
  const shell = Bun.which("setsid") ? ["setsid", "--ctty", "bash"] : ["bash"];
  const proc = Bun.spawn(shell, {
    terminal,
    cwd: opts.cwd,
    // TERM must match the PTY's name or full-screen programs (vim, less) misrender.
    env: { ...process.env, ...opts.env, TERM: "xterm-256color", TERM_PROGRAM: "cortex" },
  });
  session.terminal = terminal;
  session.proc = proc;
  void proc.exited.then(() => teardown(sessionId, session));
  sessions.set(sessionId, session);
  return session;
}

export function attach(sessionId: string, ws: WSContext): TerminalSession | undefined {
  const session = sessions.get(sessionId);
  if (!session) return undefined;
  clearTimeout(session.idleTimer);
  session.idleTimer = undefined;
  session.attached.set(ws.raw, ws);
  if (session.buffer.length > 0) ws.send(session.buffer);
  return session;
}

// A socket dropped without an explicit close (reload, wifi blip, sleep): keep the PTY for the idle window in case it reattaches.
export function detach(sessionId: string, ws: WSContext): void {
  const session = sessions.get(sessionId);
  if (!session) return;
  session.attached.delete(ws.raw);
  if (session.attached.size > 0) return;
  session.idleTimer = setTimeout(() => teardown(sessionId), idleReleaseMs());
}

// Kills the shell now, skipping the idle grace window.
export function closeTerminal(sessionId: string): void {
  teardown(sessionId);
}

export function resize(sessionId: string, cols: number, rows: number): void {
  sessions.get(sessionId)?.terminal.resize(cols, rows);
}

export function write(sessionId: string, data: Uint8Array): void {
  sessions.get(sessionId)?.terminal.write(data);
}

export function hasTerminal(sessionId: string): boolean {
  return sessions.has(sessionId);
}
