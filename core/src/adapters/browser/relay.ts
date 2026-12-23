// Looks like a Chrome to agent-browser on core's loopback, and passes its DevTools commands to the extension in the user's browser. One endpoint per task, which sees only that task's tabs.
import type { ServerWebSocket } from "bun";
import { randomBytes } from "node:crypto";
import { LINK_MAX_BYTES, type UserBrowserEvent, type UserBrowserRequest, type UserTab } from "@cortex/shared";

type Command = { id: number; method: string; params?: Record<string, unknown>; sessionId?: string };
/** `moves`: pointer moves the browser has not confirmed yet. */
type Socket = ServerWebSocket<{ task: string; moves: Set<Promise<unknown>> }>;

const target = (tab: number) => `tab-${tab}`;
const tabOf = (id: string) => (/^tab-\d+$/.test(id) ? Number(id.slice(4)) : null);
const info = (t: UserTab) => ({ targetId: target(t.tab), type: "page", title: t.title, url: t.url || "about:blank", attached: false, canAccessOpener: false });

/** `ask` sends one request about a task's tabs to its browser. */
export function startRelay(ask: <T>(task: string, r: UserBrowserRequest) => Promise<T>) {
  // Only agent-browser, started by core, is told the address.
  const secret = randomBytes(24).toString("base64url");
  const sockets = new Set<Socket>();
  const of = (task: string) => [...sockets].filter((ws) => ws.data.task === task);
  // Frames from other sites get a session of their own, inside a tab.
  const frames = new Map<string, number>();

  /** Commands to the browser as a whole; the user's Chrome has none, so the few agent-browser needs are answered from the task's tabs. */
  async function whole(task: string, m: Command): Promise<unknown> {
    switch (m.method) {
      case "Browser.getVersion":
        return { protocolVersion: "1.3", product: "Chrome", revision: "", userAgent: "", jsVersion: "" };
      case "Target.getTargets":
        return { targetInfos: (await ask<UserTab[]>(task, { op: "tabs", task })).map(info) };
      case "Target.createTarget":
        return { targetId: target((await ask<UserTab>(task, { op: "newTab", task })).tab) };
      case "Target.attachToTarget":
        return { sessionId: m.params?.targetId };
      case "Target.closeTarget": {
        const tab = tabOf(String(m.params?.targetId));
        if (tab !== null) await ask(task, { op: "closeTab", task, tab });
        return { success: true };
      }
      case "Target.setDiscoverTargets":
      case "Target.activateTarget":
      case "Browser.close":
        return {};
      default:
        throw new Error(`${m.method} is not available in the user's browser.`);
    }
  }

  async function answer(ws: Socket, m: Command) {
    const back = (body: object) => ws.send(JSON.stringify({ id: m.id, ...(m.sessionId ? { sessionId: m.sessionId } : {}), ...body }));
    const { task, moves } = ws.data;
    try {
      // The user's tab in front stays in front.
      if (!m.sessionId || m.method === "Page.bringToFront") return back({ result: m.sessionId ? {} : await whole(task, m) });
      const root = tabOf(m.sessionId);
      const tab = root ?? frames.get(m.sessionId);
      if (tab === undefined) throw new Error("Session with given id not found.");
      const send = () => ask(task, { op: "command", task, tab, ...(root === null ? { session: m.sessionId } : {}), method: m.method, params: m.params ?? {} });
      // A natural pointer path is some sixty moves, each a round trip to the user's browser, so a move is not waited for; the press after them is.
      if (m.method === "Input.dispatchMouseEvent" && m.params?.type === "mouseMoved") {
        const move = send().catch(() => {});
        moves.add(move);
        void move.then(() => moves.delete(move));
        return back({ result: {} });
      }
      if (m.method.startsWith("Input.")) await Promise.all(moves);
      back({ result: (await send()) ?? {} });
    } catch (e) {
      back({ error: { code: -32000, message: e instanceof Error ? e.message : String(e) } });
    }
  }

  const server = Bun.serve<Socket["data"]>({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req, srv) {
      const [, key, task] = new URL(req.url).pathname.split("/");
      if (key === secret && task && srv.upgrade(req, { data: { task, moves: new Set() } })) return undefined;
      return new Response(null, { status: 404 });
    },
    websocket: {
      maxPayloadLength: LINK_MAX_BYTES,
      open: (ws) => void sockets.add(ws),
      message: (ws, raw) => void answer(ws, JSON.parse(String(raw)) as Command),
      close: (ws) => void sockets.delete(ws),
    },
  });

  const tell = (task: string, m: object) => {
    for (const ws of of(task)) ws.send(JSON.stringify(m));
  };

  return {
    endpoint: (task: string) => `ws://127.0.0.1:${server.port}/${secret}/${task}`,
    event(e: UserBrowserEvent) {
      if (e.event === "opened") tell(e.task, { method: "Target.targetCreated", params: { targetInfo: info(e.tab) } });
      else if (e.event === "closed") tell(e.task, { method: "Target.targetDestroyed", params: { targetId: target(e.tab) } });
      else if (e.event === "devtools") {
        const p = e.params as { sessionId?: string };
        if (e.method === "Target.attachedToTarget" && p.sessionId) frames.set(p.sessionId, e.tab);
        if (e.method === "Target.detachedFromTarget" && p.sessionId) frames.delete(p.sessionId);
        tell(e.task, { method: e.method, params: e.params, sessionId: e.session ?? target(e.tab) });
      }
    },
    /** The browser forgot what it was doing: agent-browser starts over with the tabs that are left. */
    restart(task: string) {
      for (const ws of of(task)) ws.close();
    },
  };
}
