// README screenshots: a throwaway dev instance on a temp data folder, real tasks on a real model, each shot in light and dark.
// SHOTS_MODEL=gemma4:31b-cloud bun scripts/screenshots.ts   (needs Ollama with that model, openssl, and Chromium from `bunx playwright-core install chromium`, since Chrome loads no extension for a script; stop `bun run dev` first)
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";

const MODEL = process.env.SHOTS_MODEL;
const OLLAMA = process.env.SHOTS_OLLAMA_URL ?? "http://localhost:11434";
const CORE = "http://localhost:8792";
const OUT = join(import.meta.dir, "..", "docs", "images");
// The site the task is signed in to, invented and served by this script.
const LIBRARY = "library.example.com";
const PASSWORD = "screenshots-only-password";
// A model reply or an approval can take this long on a slow model.
const STEP_MS = 180_000;

if (!MODEL) throw new Error("Set SHOTS_MODEL to an Ollama model name, such as gemma4:31b-cloud.");
if (
  await fetch(CORE).then(
    () => true,
    () => false,
  )
)
  throw new Error(`${CORE} is in use: stop \`bun run dev\` first.`);

const data = mkdtempSync(join(tmpdir(), "cortex-shots-"));
const dev: ChildProcess = spawn("bun", ["run", "dev"], {
  cwd: join(import.meta.dir, ".."),
  env: { ...process.env, CORTEX_DATA: data, CORTEX_PASSWORD: PASSWORD, CORTEX_OLLAMA_URL: OLLAMA },
  stdio: "ignore",
  detached: true,
});
const ROOT = join(import.meta.dir, "..");
await Bun.$`bun run --cwd extension build`.cwd(ROOT).quiet();
const library = await librarySite();
const extension = join(ROOT, "extension", "dist");
const browser = await chromium.launchPersistentContext(join(data, "chromium"), {
  channel: "chromium",
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  args: [
    "--use-mock-keychain",
    "--password-store=basic",
    "--ignore-certificate-errors",
    `--host-resolver-rules=MAP ${LIBRARY} 127.0.0.1:${library.port}`,
    `--load-extension=${extension}`,
    `--disable-extensions-except=${extension}`,
  ],
});
let page: Page | undefined;

try {
  await until(
    () =>
      fetch(CORE).then(
        (r) => r.ok,
        () => false,
      ),
    "core to start",
  );
  page = await browser.newPage();

  await page.goto(CORE);
  await page.locator("input[type=password]").fill(PASSWORD);
  await page.keyboard.press("Enter");
  await page.getByText("Choose a model").click();
  await page.getByText(MODEL, { exact: true }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByText("Skip for now").click();

  await (
    await send(
      page,
      "Build a small web app that splits shared costs for a weekend trip between Priya, Sam and Jordan: add an expense, see who owes whom. Keep it to one Bun server and plain HTML, and start it as a background app on port 8000.",
    )
  ).done();

  const settle = await send(page, 'Add a "Settle up" button that records each payment and clears the balances once everyone is square.');
  await settle.asked();
  await Bun.sleep(3000); // the diff view loads after the slip
  await shoot(page, "task-approval");
  const task = page.url();
  await page.goto(CORE);
  await page.getByRole("button", { name: "Hide on this device" }).click();
  await shoot(page, "home");
  await page.goto(task);
  await settle.done();
  await page.goto(`${CORE}/tasks`);
  await shoot(page, "tasks");
  await page.goto(CORE);
  await (await send(page, "Every weekday at 8:00, read the Hacker News front page and give me the stories about self-hosting or local models, one line each.")).done();
  await Bun.sleep(5000); // the task's title is written after its first reply
  await page.goto(`${CORE}/scheduled`);
  await shoot(page, "scheduled");

  await connectBrowser(page);
  await page.goto(CORE);
  await page.getByRole("combobox", { name: "Browser" }).click();
  await page.getByRole("option", { name: "my-browser" }).click();
  const renew = await send(page, `Look at my loans on https://${LIBRARY}/ and renew the book that is due first.`);
  await renew.done();
  const theirs = browser.pages().find((p) => p.url().includes(LIBRARY));
  if (!theirs) throw new Error("The library page is gone.");
  await shoot(theirs, "your-browser");
} catch (e) {
  const at = join(tmpdir(), "cortex-shots-failure.png");
  await page?.screenshot({ path: at, fullPage: true });
  console.error(`The page when it failed: ${at}`);
  throw e;
} finally {
  // The development box runs commands as host processes that outlive it.
  if (page) await stopEverything(page).catch((e) => console.error("Stopping jobs failed; check port 8000:", e));
  await browser.close();
  library.stop(true);
  const exited = new Promise((done) => dev.once("exit", done));
  if (dev.pid) process.kill(-dev.pid);
  await exited;
  rmSync(data, { recursive: true, force: true });
}

async function until(check: () => Promise<boolean>, what: string, ms = STEP_MS) {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(1000)) if (await check().catch(() => false)) return;
  throw new Error(`Timed out waiting for ${what}.`);
}

/** A library account page over https, which is all the extension lets a task open. */
async function librarySite() {
  const [key, cert] = [join(data, "key.pem"), join(data, "cert.pem")];
  await Bun.$`openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=${LIBRARY} -keyout ${key} -out ${cert}`.quiet();
  const loans = [
    ["The Left Hand of Darkness", "Ursula K. Le Guin", "Friday"],
    ["A Pattern Language", "Christopher Alexander", "in 2 weeks"],
    ["Braiding Sweetgrass", "Robin Wall Kimmerer", "in 3 weeks"],
  ];
  const rows = loans.map(
    ([title, author, due]) =>
      `<li><div><h2>${title}</h2><p>${author}</p></div><p>Due <b>${due}</b></p><button aria-label="Renew ${title}" onclick="this.parentElement.querySelector('b').textContent = 'in 4 weeks'; this.textContent = 'Renewed'">Renew</button></li>`,
  );
  const css = `:root{color-scheme:light dark} body{margin:0;font:18px/1.5 Georgia,serif;background:light-dark(#fff,#16191d);color:light-dark(#1d2733,#e6e9ed)}
    header{display:flex;justify-content:space-between;padding:22px 72px;background:#1f4d57;color:#fff} main{padding:40px 72px} h1{font-size:36px;margin:0 0 16px} h2{font-size:22px;margin:0} p{margin:0}
    ul{padding:0;margin:0} li{display:grid;grid-template-columns:1fr 200px 130px;align-items:center;padding:26px 0;border-top:1px solid light-dark(#d5dbe1,#39414a)} div p{opacity:.7}
    button{font:inherit;padding:8px 0;border:1px solid #2d7180;border-radius:6px;background:none;color:inherit}`;
  const html = `<!doctype html><title>My loans</title><style>${css}</style><header><b>Riverside Library</b><span>Signed in as Priya</span></header><main><h1>My loans</h1><ul>${rows.join("")}</ul></main>`;
  return Bun.serve({ port: 0, hostname: "127.0.0.1", tls: { key: Bun.file(key), cert: Bun.file(cert) }, fetch: () => new Response(html, { headers: { "content-type": "text/html" } }) });
}

/** Connects this browser and allows the library, as the user does in the extension's popup. */
async function connectBrowser(page: Page) {
  const worker = browser.serviceWorkers()[0] ?? (await browser.waitForEvent("serviceworker"));
  const popup = await browser.newPage();
  await popup.goto(new URL("popup.html", worker.url()).href);
  const press = (m: object) => popup.evaluate((m) => (globalThis as unknown as { chrome: { runtime: { sendMessage(m: object): Promise<unknown> } } }).chrome.runtime.sendMessage(m), m);
  await press({ ask: "connect", cortex: { url: CORE, name: "my-browser" } });
  await until(async () => ((await (await page.request.get(`${CORE}/api/connections`)).json()) as { link?: { online: boolean } }[]).some((c) => c.link?.online), "the browser to connect");
  await press({ ask: "allow", site: LIBRARY, length: "always" });
  await popup.close();
}

/** Sends a message to the open task, or starts one from Home, then approves each ask until that run is done. */
async function send(page: Page, text: string) {
  const sent = Date.now();
  await page.getByPlaceholder(/Start a task|Reply/).fill(text);
  await page.keyboard.press("ControlOrMeta+Enter");
  await page.waitForURL(/\/t\//);
  const id = new URL(page.url()).pathname.split("/").pop();
  return {
    asked: () => until(() => page.getByRole("button", { name: "Deny" }).isVisible(), "an ask"),
    done: () =>
      until(async () => {
        // Beside Deny, since a finished step may carry the same word as an ask's button.
        const deny = page.getByRole("button", { name: "Deny" }).last();
        if (await deny.isVisible()) await deny.locator("xpath=..").getByRole("button").last().click({ timeout: 5000 });
        const task = ((await (await page.request.get(`${CORE}/api/tasks`)).json()) as TaskRow[]).find((t) => t.id === id);
        if (task?.status === "failed") throw new Error(`The task failed: ${page.url()}`);
        return task?.status === "done" && task.updatedAt >= sent;
      }, "the run to finish"),
  };
}

type TaskRow = { id: string; status: string; updatedAt: number };

/** Stops running tasks and jobs, and waits until no job runs. */
async function stopEverything(page: Page) {
  const get = async <T>(path: string) => (await (await page.request.get(`${CORE}/api${path}`)).json()) as T;
  for (const task of (await get<TaskRow[]>("/tasks")).filter((t) => t.status === "running" || t.status === "waiting")) await page.request.post(`${CORE}/api/tasks/${task.id}/stop`);
  const running = async () => (await get<{ jobs: { id: string; state: string }[] }>("/activity")).jobs.filter((j) => j.state === "running");
  for (const job of await running()) await page.request.post(`${CORE}/api/jobs/${job.id}/stop`);
  for (const app of await get<{ id: string }[]>("/apps")) await page.request.post(`${CORE}/api/apps/${app.id}/stop`);
  await until(async () => (await running()).length === 0, "jobs to stop", 30_000);
}

async function shoot(page: Page, name: string) {
  await page.waitForTimeout(1500); // a page fetches its rows after it loads
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(OUT, `${name}-${scheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
}
