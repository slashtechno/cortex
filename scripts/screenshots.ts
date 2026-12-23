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
const CLINIC = "clinic.example.com";
const PASSWORD = "screenshots-only-password";
// A model reply or an approval can take this long on a slow model.
const STEP_MS = 180_000;
const SCHEMES = ["light", "dark"] as const;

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
const stopDev = () => void (dev.pid && process.kill(-dev.pid));
process.once("exit", stopDev);
const ROOT = join(import.meta.dir, "..");
// The web app answers once the dev server has built the extension.
await until(() => fetch(CORE).then((r) => r.ok), "core to start");
const clinic = await clinicSite();
const extension = join(ROOT, "extension", "dist");
const browser = await chromium.launchPersistentContext(join(data, "chromium"), {
  channel: "chromium",
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
  args: [
    "--use-mock-keychain",
    "--password-store=basic",
    "--ignore-certificate-errors",
    `--host-resolver-rules=MAP ${CLINIC} 127.0.0.1:${clinic.port}`,
    `--load-extension=${extension}`,
    `--disable-extensions-except=${extension}`,
  ],
});
let page: Page | undefined;

try {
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
  await (await send(page, `Move my check-up on https://${CLINIC}/ to the first free time on Wednesday.`)).done();
  const theirs = browser.pages().find((p) => p.url().includes(CLINIC));
  if (!theirs) throw new Error("The clinic's page is gone.");
  const site = await capture(theirs);
  await page.setViewportSize({ width: 500, height: 560 });
  await page.locator("button[aria-expanded=false]", { hasText: "in your browser" }).last().click();
  await together(site, await capture(page), "your-browser");
} catch (e) {
  const at = join(tmpdir(), "cortex-shots-failure.png");
  await page?.screenshot({ path: at, fullPage: true });
  console.error(`The page when it failed: ${at}`);
  throw e;
} finally {
  // The development box runs commands as host processes that outlive it.
  if (page) await stopEverything(page).catch((e) => console.error("Stopping jobs failed; check port 8000:", e));
  await browser.close();
  clinic.stop(true);
  const exited = new Promise((done) => dev.once("exit", done));
  process.off("exit", stopDev);
  stopDev();
  await exited;
  rmSync(data, { recursive: true, force: true });
}

async function until(check: () => Promise<boolean>, what: string, ms = STEP_MS) {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(1000)) if (await check().catch(() => false)) return;
  throw new Error(`Timed out waiting for ${what}.`);
}

/** A clinic's booking page over https, which is all the extension lets a task open: a week of times, where pressing a free one moves the check-up there. */
async function clinicSite() {
  const [key, cert] = [join(data, "key.pem"), join(data, "cert.pem")];
  await Bun.$`openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=${CLINIC} -keyout ${key} -out ${cert}`.quiet();
  const days = ["Monday 9", "Tuesday 10", "Wednesday 11", "Thursday 12", "Friday 13"];
  const times = ["08:30", "09:15", "10:00", "10:45", "11:30", "13:00", "13:45", "14:30", "15:15"];
  const taken = new Set([0, 1, 3, 6, 7, 10, 11, 13, 15, 18, 20, 22, 24, 27, 29, 31, 33, 36, 38, 40, 42]);
  const MINE = 26;
  const slot = (day: string, time: string, n: number) =>
    n === MINE
      ? `<button class="mine" disabled>${time}<b>Your check-up</b></button>`
      : taken.has(n)
        ? `<button disabled>${time}</button>`
        : `<button aria-label="${day} March, ${time}, free" onclick="move(this, '${day} March', '${time}')">${time}</button>`;
  const grid = times.flatMap((time, t) => days.map((day, d) => slot(day, time, t * days.length + d))).join("");
  const css = `:root{color-scheme:light dark;--line:light-dark(#dde3ea,#333b45);--soft:light-dark(#f4f7fa,#1d2228);--blue:light-dark(#1f5fbf,#7fb0ff)} *{box-sizing:border-box}
    body{margin:0;zoom:1.3;font:15px/1.45 system-ui;background:light-dark(#fff,#14181c);color:light-dark(#1c2733,#e4e8ed)} p{margin:0;opacity:.75} h1{font-size:25px;margin:0} h2{font-size:16px;margin:0 0 6px}
    header{display:flex;align-items:center;gap:26px;height:60px;padding:0 28px;border-bottom:1px solid var(--line)} header b{font-size:18px;color:var(--blue);margin-right:12px} header span:last-child{margin-left:auto}
    main{display:grid;grid-template-columns:230px 1fr;gap:28px;padding:26px 28px} aside{display:grid;gap:14px;align-content:start} aside div{padding:16px;border:1px solid var(--line);border-radius:10px;background:var(--soft)}
    #date{font-weight:600;opacity:1;color:var(--blue)} nav{display:flex;justify-content:space-between;align-items:center;margin-bottom:18px}
    section>div{display:grid;grid-template-columns:repeat(5,1fr);gap:9px} .day{font-weight:600;text-align:center;padding:6px 0}
    button{font:inherit;height:46px;border:1px solid var(--blue);border-radius:8px;background:none;color:var(--blue)} button:disabled{border-color:transparent;background:var(--soft);color:light-dark(#9aa5b1,#5d6772);text-decoration:line-through}
    button.mine{background:light-dark(#1f5fbf,#2d6fd2);color:#fff;text-decoration:none;line-height:1.25} .mine b{display:block;font-size:12.5px}`;
  const script = `function move(to, day, time) { const from = document.querySelector(".mine"); from.className = ""; from.disabled = false; from.querySelector("b").remove();
    to.className = "mine"; to.disabled = true; to.innerHTML = time + "<b>Your check-up</b>"; date.textContent = day + ", " + time; said.textContent = "Moved. We sent you a confirmation."; }`;
  const html = `<!doctype html><title>Appointments</title><style>${css}</style><header><b>Harbour Street Clinic</b><span>Appointments</span><span>Prescriptions</span><span>Messages</span><span>Priya</span></header>
    <main><aside><div><h2>Your check-up</h2><p id="date">Tuesday 10 March, 13:00</p><p>30 minutes with Dr. Okafor</p><p id="said" role="status"></p></div><div><h2>To move it</h2><p>Choose any free time. Struck-out times are taken.</p></div><div><h2>Getting here</h2><p>14 Harbour Street, second floor</p></div></aside>
    <section><nav><h1>9 to 13 March</h1><p>Dr. Okafor</p></nav><div>${days.map((d) => `<span class="day">${d}</span>`).join("")}${grid}</div></section></main><script>${script}</script>`;
  return Bun.serve({ port: 0, hostname: "127.0.0.1", tls: { key: Bun.file(key), cert: Bun.file(cert) }, fetch: () => new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } }) });
}

/** Connects this browser and allows the clinic, as the user does in the extension's popup. */
async function connectBrowser(page: Page) {
  const worker = browser.serviceWorkers()[0] ?? (await browser.waitForEvent("serviceworker"));
  const popup = await browser.newPage();
  await popup.goto(new URL("popup.html", worker.url()).href);
  const press = (m: object) => popup.evaluate((m) => (globalThis as unknown as { chrome: { runtime: { sendMessage(m: object): Promise<unknown> } } }).chrome.runtime.sendMessage(m), m);
  await press({ ask: "connect", cortex: { url: CORE, name: "my-browser" } });
  await until(async () => ((await (await page.request.get(`${CORE}/api/connections`)).json()) as { link?: { online: boolean } }[]).some((c) => c.link?.online), "the browser to connect");
  await press({ ask: "allow", site: CLINIC, length: "always" });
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

type Shots = Record<(typeof SCHEMES)[number], Buffer>;

async function capture(page: Page): Promise<Shots> {
  await page.waitForTimeout(1500); // a page fetches its rows after it loads
  const shots = {} as Shots;
  for (const scheme of SCHEMES) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(500);
    shots[scheme] = await page.screenshot();
  }
  await page.emulateMedia({ colorScheme: "light" });
  return shots;
}

async function shoot(page: Page, name: string) {
  const shots = await capture(page);
  for (const scheme of SCHEMES) await Bun.write(join(OUT, `${name}-${scheme}.png`), shots[scheme]);
}

/** The site, and in a window of its own the task that works in it, both as captured. The windows are drawn, since a page's capture has none. */
async function together(site: Shots, task: Shots, name: string) {
  const canvas = await browser.newPage();
  const img = (shot: Buffer) => `<img src="data:image/png;base64,${shot.toString("base64")}">`;
  const css = `body{margin:0;height:900px;font:14px system-ui;background:light-dark(#dcd8cf,#2b2823);color:light-dark(#333,#ddd)}
    figure{position:absolute;margin:0;border-radius:12px;overflow:hidden;background:light-dark(#fff,#3a3732);box-shadow:0 0 0 1px light-dark(#0002,#fff2),0 16px 44px #0005} img{display:block;width:100%}
    .tabs,.bar{display:flex;align-items:center;gap:8px;height:42px;padding:0 14px} .tabs{background:light-dark(#e9e6df,#24221e)} i{width:12px;height:12px;border-radius:50%;background:light-dark(#c9c4b9,#55514a)}
    .group{margin-left:12px;padding:3px 10px;border-radius:7px;background:#5f6368;color:#fff;font-weight:600} .tab{align-self:end;padding:8px 18px;border-radius:9px 9px 0 0;background:light-dark(#fff,#3a3732)}
    .group + .tab{border-top:2px solid #5f6368} .url{flex:1;padding:6px 14px;border-radius:99px;background:light-dark(#f1efe9,#292622)}`;
  for (const scheme of SCHEMES) {
    await canvas.setContent(`<style>:root{color-scheme:${scheme}}${css}</style>
      <figure style="left:28px;top:24px;width:1180px"><div class="tabs"><i></i><i></i><i></i><span class="group">Cortex</span><span class="tab">Appointments</span></div><div class="bar"><span class="url">${CLINIC}</span></div>${img(site[scheme])}</figure>
      <figure style="right:28px;bottom:24px;width:470px"><div class="tabs"><i></i><i></i><i></i><span class="tab">Cortex</span></div>${img(task[scheme])}</figure>`);
    await canvas.waitForTimeout(300);
    await canvas.screenshot({ path: join(OUT, `${name}-${scheme}.png`) });
  }
  await canvas.close();
}
