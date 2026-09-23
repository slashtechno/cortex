// One PTY per session, backing the human-facing terminal (app/src/routes/terminalWs.ts). Uses
// Bun's own native `Bun.Terminal`/`Bun.spawn({ terminal })` — no node-pty: confirmed by hand that
// node-pty compiles and spawns fine under Bun on Linux but its onData event never fires there (a
// Bun node:net compat gap wrapping the raw PTY master fd), while Bun.Terminal is first-party and
// works correctly.
//
// The PTY is decoupled from any one WebSocket connection on purpose — app's terminalWs.ts pins the
// sandbox container and reattaches a dropped connection to this SAME running shell rather than a
// fresh one, and multiple attached sockets for one session are a deliberate shared-attach (every
// attached socket sees the same output and can type into the same shell), not independent
// terminals — see claude-plans/compiled-munching-wombat.md.
import type { WSContext } from "hono/ws";

interface TerminalSession {
  terminal: Bun.Terminal;
  proc: Bun.Subprocess;
  // Bounded replay buffer for a newly (re)attaching socket — NOT durable: lives only in this
  // process's memory, gone on container restart, unlike the event-sourced state the rest of
  // Cortex relies on for resilience. Deliberately not chunk-per-write; concatenated so a huge
  // number of tiny writes can't inflate chunk-array overhead independent of actual byte volume.
  buffer: Uint8Array;
  attached: Set<WSContext>;
  idleTimer?: Timer;
}

const MAX_BUFFER_BYTES = 64 * 1024;
const IDLE_RELEASE_MS = 90_000;

const sessions = new Map<string, TerminalSession>();

function appendBuffer(session: TerminalSession, chunk: Uint8Array): void {
  const combined = new Uint8Array(session.buffer.length + chunk.length);
  combined.set(session.buffer, 0);
  combined.set(chunk, session.buffer.length);
  session.buffer = combined.length > MAX_BUFFER_BYTES ? combined.slice(combined.length - MAX_BUFFER_BYTES) : combined;
}

function broadcast(session: TerminalSession, chunk: Uint8Array): void {
  appendBuffer(session, chunk);
  for (const ws of session.attached) {
    if (ws.readyState === 1) ws.send(chunk);
  }
}

function teardown(sessionId: string): void {
  const session = sessions.get(sessionId);
  if (!session) return;
  sessions.delete(sessionId);
  clearTimeout(session.idleTimer);
  for (const ws of session.attached) ws.close(1001, "terminal closed");
  session.terminal.close();
}

export interface TerminalSpawnOptions {
  cwd: string;
  cols: number;
  rows: number;
  env?: Record<string, string>;
}

// Returns the existing session untouched if one's already running for this sessionId — a
// reconnect must not respawn a shell or lose its cwd/env, only reattach to it.
export function getOrCreateTerminal(sessionId: string, opts: TerminalSpawnOptions): TerminalSession {
  const existing = sessions.get(sessionId);
  if (existing) return existing;

  const session: TerminalSession = {
    terminal: undefined as unknown as Bun.Terminal,
    proc: undefined as unknown as Bun.Subprocess,
    buffer: new Uint8Array(0),
    attached: new Set(),
  };
  const terminal = new Bun.Terminal({
    cols: opts.cols,
    rows: opts.rows,
    name: "xterm-256color",
    data: (_term, data) => broadcast(session, data),
    exit: () => teardown(sessionId),
  });
  const proc = Bun.spawn(["bash"], {
    terminal,
    cwd: opts.cwd,
    // TERM matches the PTY's own "xterm-256color" name above — without it, full-screen programs
    // (vim, top, less) misrender since bash's own default guess doesn't know the real terminal
    // capabilities. TERM_PROGRAM follows the convention other terminal apps (iTerm, VS Code) set,
    // so shell config/prompts can detect "this is Cortex's terminal" the same way.
    env: { ...process.env, ...opts.env, TERM: "xterm-256color", TERM_PROGRAM: "cortex" },
  });
  session.terminal = terminal;
  session.proc = proc;
  sessions.set(sessionId, session);
  return session;
}

export function attach(sessionId: string, ws: WSContext): TerminalSession | undefined {
  const session = sessions.get(sessionId);
  if (!session) return undefined;
  clearTimeout(session.idleTimer);
  session.idleTimer = undefined;
  session.attached.add(ws);
  if (session.buffer.length > 0) ws.send(session.buffer);
  return session;
}

// Called when a socket disconnects without an explicit close request (transport drop — reload,
// wifi blip, laptop sleep). Keeps the PTY alive for IDLE_RELEASE_MS in case something reattaches,
// instead of killing it the instant the last socket goes away.
export function detach(sessionId: string, ws: WSContext): void {
  const session = sessions.get(sessionId);
  if (!session) return;
  session.attached.delete(ws);
  if (session.attached.size > 0) return;
  session.idleTimer = setTimeout(() => teardown(sessionId), IDLE_RELEASE_MS);
}

// Explicit "close terminal" — kills the shell now, skipping the idle grace window.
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
