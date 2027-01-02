// Makes the README's pictures: a Cortex of its own with an invented person's sessions, in light and dark.
// It needs Chrome, and no model, box or account.
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";

const data = mkdtempSync(join(tmpdir(), "cortex-screenshots-"));
const port = 18799;
Object.assign(process.env, { CORTEX_DATA: data, CORTEX_PORT: String(port) });

// Answers for pouch and for a model server, which the pages ask for their lists.
const others = createServer((request, response) => {
  const boxes = ["bakery", "inbox"].map((name) => ({ name, owner: "robin", status: "running", apps: [] }));
  const me = { user: { name: "robin" }, app_domain: "example.com" };
  const answer = request.url?.endsWith("/me")
    ? me
    : request.url?.includes("models")
      ? { data: [{ id: "qwen3-coder" }] }
      : boxes;
  response.end(JSON.stringify(answer));
}).listen(0, "127.0.0.1");
await new Promise((resolve) => others.once("listening", resolve));
const url = `http://127.0.0.1:${(others.address() as AddressInfo).port}`;

await import("../server/main.ts");
const { listUsers, issueToken } = await import("../server/auth/users.ts");
const { cookieNames } = await import("../server/auth/guard.ts");
const { setSetting } = await import("../server/db.ts");
const { addAccount, listAccounts } = await import("../server/accounts/store.ts");
const { addSession, addItem, updateSession } = await import("../server/sessions/store.ts");
const { saveSchedule } = await import("../server/schedules/store.ts");

const user = listUsers()[0]!.id;
setSetting(user, "pouch", { url, token: "none" });
addAccount(user, { name: "Ollama", service: "Ollama", url, key: "" });
const start = { account_id: listAccounts(user)[0]!.id, model: "qwen3-coder", mode: "auto" as const };
setSetting(user, "defaults", { model: { account_id: start.account_id, model: start.model } });
const session = (title: string, box: string) =>
  addSession({ ...start, user_id: user, title, box, folder: `/home/dev/${box}` }).id;
const minutesAgo = (minutes: number) => Date.now() - minutes * 60_000;

const links = session("Check the site for broken links", "bakery");
updateSession(links, { seen: 1, updated_at: minutesAgo(26 * 60) });
const mail = session("Morning mail", "inbox");
addItem(mail, { type: "text", data: { text: "Two mails need an answer." } });
updateSession(mail, { seen: 0, updated_at: minutesAgo(55) });
const feed = session("Add an RSS feed to the blog", "bakery");
updateSession(feed, { state: "working", updated_at: minutesAgo(3) });

const prices = session("Fix the rounding in the order total", "bakery");
addItem(prices, {
  type: "user",
  data: { text: "An order of three rolls at 1.15 shows 3.4499. Find out why, and fix it.", sent: true },
});
const before =
  "export function total(items: Item[]) {\n  return items.reduce((sum, item) => sum + item.price * item.count, 0);\n}\n";
addItem(prices, {
  type: "step",
  data: { key: "1", kind: "search", title: "total(", status: "done", output: "src/order.ts:12" },
});
addItem(prices, { type: "step", data: { key: "2", kind: "read", title: "src/order.ts", status: "done" } });
addItem(prices, {
  type: "text",
  data: {
    text: "`total` adds prices as fractions, and those are not exact. I will count in **cents** and divide once, at the end.",
  },
});
addItem(prices, {
  type: "approval",
  data: {
    kind: "edit",
    title: "src/order.ts",
    detail: "",
    answer: "waiting",
    diffs: [
      {
        path: "src/order.ts",
        before,
        after: before.replace(
          "  return items.reduce((sum, item) => sum + item.price * item.count, 0);",
          "  const cents = items.reduce((sum, item) => sum + Math.round(item.price * 100) * item.count, 0);\n  return cents / 100;",
        ),
      },
    ],
  },
});
updateSession(prices, { seen: 0, mode: "ask", state: "working" });

const schedule = (text: string, timing: string, box: string) =>
  saveSchedule(user, {
    text,
    timing,
    session_id: null,
    start: { box, folder: `/home/dev/${box}` },
  });
schedule("Sort my inbox. Draft answers to what needs one.", "0 7 * * 1-5", "inbox");
schedule("Check the site for broken links, and tell me only if there are any.", "0 9 * * 0", "bakery");

const browser = await chromium.launch({ channel: "chrome" });
const context = await browser.newContext({ viewport: { width: 1200, height: 750 }, deviceScaleFactor: 2 });
const address = `http://localhost:${port}`;
await context.addCookies([{ name: cookieNames.http, value: issueToken(user, "login"), url: address }]);
const page = await context.newPage();
for (const colorScheme of ["light", "dark"] as const) {
  await page.emulateMedia({ colorScheme });
  for (const [name, path] of [
    ["home", "/"],
    ["schedules", "/schedules"],
    ["session", `/session/${prices}`],
  ] as const) {
    await page.goto(address + path);
    await page.waitForTimeout(1500); // the diff colours itself after it is there
    await page.screenshot({ path: `docs/images/${name}-${colorScheme}.png` });
  }
}
await browser.close();
rmSync(data, { recursive: true });
process.exit(0);
