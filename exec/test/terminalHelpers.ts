// Shared by the terminal tests: a WebSocket client that collects PTY output as text.
export const AUTH = { headers: { Authorization: "Bearer test-exec-token" } } as any;

export function connect(port: number, sessionId: string): { ws: WebSocket; messages: string[]; opened: Promise<void> } {
  const ws = new WebSocket(`ws://localhost:${port}/terminal/ws?session=${sessionId}`, AUTH);
  ws.binaryType = "arraybuffer";
  const messages: string[] = [];
  const decoder = new TextDecoder();
  ws.addEventListener("message", (evt) => {
    messages.push(typeof evt.data === "string" ? evt.data : decoder.decode(evt.data as ArrayBuffer));
  });
  const opened = new Promise<void>((resolve) => (ws.onopen = () => resolve()));
  return { ws, messages, opened };
}

export function waitFor(getText: () => string, needle: string, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      if (getText().includes(needle)) return resolve();
      if (Date.now() - start > timeoutMs) return reject(new Error(`timed out waiting for ${JSON.stringify(needle)}`));
      setTimeout(check, 50);
    };
    check();
  });
}

export const INIT = JSON.stringify({ type: "init", cwd: "/tmp", cols: 80, rows: 24 });

// Types a command whose OUTPUT differs from its echoed text (`$((a+b))` is only expanded by the
// shell), so seeing `<prefix><sum>` proves the shell ran it rather than the PTY echoing keystrokes.
let counter = 0;
export async function runMarker(ws: WebSocket, getText: () => string, prefix: string): Promise<string> {
  const n = ++counter;
  const marker = `${prefix}${n + n}`;
  ws.send(new TextEncoder().encode(`echo ${prefix}$((${n}+${n}))\r`));
  await waitFor(getText, marker);
  return marker;
}

export const count = (text: string, needle: string) => text.split(needle).length - 1;

// Closes every PTY a test file started, so no shell outlives the run.
export async function closeTerminals(port: number, sessionIds: string[]): Promise<void> {
  await Promise.all(
    sessionIds.map((id) => fetch(`http://localhost:${port}/terminal/close?session=${id}`, { method: "POST", headers: AUTH.headers }))
  );
}
