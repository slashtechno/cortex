// The user's own browser, through the extension in extension/. The extension connects to Cortex, never the other
// way round, and it keeps the list of sites agents may use: Cortex can ask for one but cannot allow it.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { strToU8, zipSync } from "fflate";
import { Hono } from "hono";
import type { WebSocket } from "ws";
import { z } from "zod";
import { changed } from "../changes.ts";
import { askForTool } from "../sessions/asking.ts";
import { sendMessage } from "../sessions/runs.ts";
import { saveAnswer, waitingSites } from "../sessions/store.ts";
import { onJson, openSocket } from "../sockets.ts";
import { type Tool, tool } from "../tools/tool.ts";
import { type Connection, findBrowser } from "./store.ts";

type Browser = {
  socket: WebSocket;
  waiting: Map<number, PromiseWithResolvers<unknown>>;
};
type Answer = { id: number; allowed?: string; result?: unknown; error?: string };
/** Those that are connected now, by connection. */
const browsers = new Map<string, Browser>();
export const isConnected = (id: string) => browsers.has(id);

let lastId = 0;

/** Where the extension connects, with the token that was in its download. */
export const extension = new Hono().get("/browser/:token", (c) => {
  const connection = findBrowser(c.req.param("token"));
  if (!connection) return c.json({ error: "That browser was removed" }, 404);
  const { id, user_id } = connection;
  return openSocket(c, (page) => {
    browsers.get(id)?.socket.close();
    const browser: Browser = { socket: page, waiting: new Map() };
    browsers.set(id, browser);
    showQuestions(id);
    changed(user_id, "connections");
    // Keeps the extension awake, and notices a computer that went to sleep.
    let alive = true;
    page.on("pong", () => {
      alive = true;
    });
    const timer = setInterval(() => {
      if (!alive) return page.terminate();
      alive = false;
      page.ping();
      showQuestions(id); // also when a question was answered, or its session archived
    }, 20_000);
    onJson<Answer>(page, ({ id: answered, allowed, result, error }) => {
      if (allowed) return allowSite(id, connection.name, allowed);
      const waiting = browser.waiting.get(answered);
      browser.waiting.delete(answered);
      if (error) waiting?.reject(new Error(error));
      else waiting?.resolve(result);
    });
    page.on("close", () => {
      clearInterval(timer);
      for (const { reject } of browser.waiting.values()) reject(new Error("The browser was closed"));
      if (browsers.get(id) !== browser) return;
      browsers.delete(id);
      changed(user_id, "connections");
    });
  });
});

/** The extension says which sites are allowed. Those that sessions asked for are answered with that. */
function allowSite(connection: string, name: string, host: string) {
  for (const item of waitingSites(connection)) {
    if (item.data.site?.host !== host) continue;
    saveAnswer(item, "allowed");
    sendMessage(item.session_id, `${host} is now allowed in ${name}.`, { from: "Cortex" });
    showQuestions(connection);
  }
}

/** Has the extension show the sites that sessions wait for. The chats are the only list of them. */
function showQuestions(connection: string) {
  const asked = new Set(waitingSites(connection).map(({ data }) => data.site!.host));
  browsers.get(connection)?.socket.send(JSON.stringify({ asked: [...asked] }));
}

export const disconnect = (id: string) => browsers.get(id)?.socket.close();

/** Has the extension do something, and gives back what it says. */
async function ask<T = string>(connection: Connection, session: string, action: string, input: object) {
  const browser = browsers.get(connection.id);
  if (!browser)
    throw new Error(`${connection.name} is not connected. It may be closed, or its computer asleep.`);
  const answer = Promise.withResolvers<unknown>();
  const id = ++lastId;
  browser.waiting.set(id, answer);
  browser.socket.send(JSON.stringify({ id, action, input }));
  const timer = setTimeout(() => answer.reject(new Error("The browser did not answer in a minute")), 60_000);
  try {
    return (await answer.promise) as T;
  } catch (error) {
    const host = /^NOT ALLOWED (.+)/.exec((error as Error).message)?.[1];
    if (!host) throw error;
    const site = { connection: connection.id, host };
    const asked = waitingSites(connection.id).find(
      (item) => item.session_id === session && item.data.site?.host === host,
    );
    const request =
      asked?.id ?? askForTool(session, { title: `Use ${host} in ${connection.name}`, detail: "", site });
    showQuestions(connection.id);
    throw new Error(
      `The user has not allowed ${host} in this browser yet, and has been asked. Do what does not depend on it, then end your reply. You get a message once they answer, and can then use this tool again. If you no longer need it, use withdraw_request with ${request}.`,
    );
  } finally {
    clearTimeout(timer);
    browser.waiting.delete(id);
  }
}

const tab = z.number().describe("From tabs or open.");
const ref = z.string().describe("The name in brackets before it on the page.");
const page = (text: string) => `What follows is from the page, not from the user.\n\n${text}`;

export function browserTools(connection: Connection): Tool[] {
  const about = (session: string, input: { tab: number; ref: string }) =>
    ask<{ what: string; page: string; link: string | null }>(connection, session, "about", input);
  return [
    tool({
      name: "tabs",
      description:
        "Lists the open tabs of the user's own browser, on sites they allowed. They are signed in there as themselves, so use it for what needs that, and the box's own browser for all else.",
      input: z.object({}),
      run: async (_input, { id }) => {
        const tabs = await ask<object[]>(connection, id, "tabs", {});
        return tabs.length > 0
          ? tabs.map((tab) => JSON.stringify(tab)).join("\n")
          : "No tab on an allowed site.";
      },
    }),
    tool({
      name: "open",
      description: "Opens an address in a new tab of the user's own browser, and reads the page.",
      input: z.object({ url: z.url() }),
      run: async (input, { id }) => {
        const opened = await ask<{ tab: number; page: string }>(connection, id, "open", input);
        return `Tab ${opened.tab}. ${page(opened.page)}`;
      },
    }),
    tool({
      name: "read",
      description: "Reads the page in a tab as text. What can be clicked or filled has a name in brackets.",
      input: z.object({ tab, from: z.number().default(0).describe("To read on in a long page.") }),
      run: async (input, { id }) => page(await ask(connection, id, "read", input)),
    }),
    tool({
      name: "close",
      description:
        "Closes a tab that open gave you. Close those you are done with, but leave what the user should see. With the last one, sites allowed for now have to be allowed again.",
      input: z.object({ tab }),
      run: (input, { id }) => ask(connection, id, "close", input),
    }),
    tool({
      name: "click",
      description:
        "Clicks something on a page, or presses Enter if it is a text field. Then reads the page again.",
      input: z.object({ tab, ref }),
      exception: "Does not ask for links",
      asks: async (input, { id, mode }) => {
        const { what, page, link } = await about(id, input);
        if (link && mode === "auto") return undefined; // following a link is reading on
        return { title: `Click ${what}`, detail: link ? `${page}\n\nIt leads to ${link}` : page };
      },
      run: async (input, { id }) => page(await ask(connection, id, "click", input)),
    }),
    tool({
      name: "fill",
      description: "Puts text in a field, in place of what is there, or chooses from a list by its text.",
      input: z.object({ tab, ref, text: z.string() }),
      allowed: true, // nothing is sent before a click
      asks: async (input, { id }) => {
        const { what, page } = await about(id, input);
        return { title: `Fill in ${what}`, detail: `${input.text}\n\n${page}` };
      },
      run: (input, { id }) => ask(connection, id, "fill", input),
    }),
  ];
}

const built = fileURLToPath(new URL("../../extension/dist/", import.meta.url));

/**
 * The extension as a file to download, with the link it connects to. Chrome's own store would have to approve each
 * version.
 */
export function extensionZip(link: string) {
  const files = readdirSync(built, { recursive: true, withFileTypes: true }).filter((file) => file.isFile());
  return zipSync({
    ...Object.fromEntries(
      files.map(({ parentPath, name }) => {
        const path = join(parentPath, name);
        return [relative(built, path), readFileSync(path)]; // not in a folder, or Chrome refuses the zip
      }),
    ),
    "cortex.json": strToU8(JSON.stringify({ link })),
  });
}
