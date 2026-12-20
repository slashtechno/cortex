// README screenshots: a throwaway dev instance on a temp data folder, real tasks on a real model, each shot in light and dark.
// SHOTS_MODEL=gemma4:31b-cloud bun scripts/screenshots.ts   (needs Ollama with that model and a local Chrome; stop `bun run dev` first)
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";

const MODEL = process.env.SHOTS_MODEL;
const OLLAMA = process.env.SHOTS_OLLAMA_URL ?? "http://localhost:11434";
const CORE = "http://localhost:8792";
const OUT = join(import.meta.dir, "..", "docs", "images");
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
const browser = await chromium.launch({ channel: "chrome" });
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
  page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })).newPage();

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
  const hide = page.getByRole("button", { name: "Hide on this device" });
  if (await hide.isVisible()) await hide.click();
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
} catch (e) {
  const at = join(tmpdir(), "cortex-shots-failure.png");
  await page?.screenshot({ path: at, fullPage: true });
  console.error(`The page when it failed: ${at}`);
  throw e;
} finally {
  // The development box runs commands as host processes that outlive it.
  if (page) await stopEverything(page).catch((e) => console.error("Stopping jobs failed; check port 8000:", e));
  await browser.close();
  const exited = new Promise((done) => dev.once("exit", done));
  if (dev.pid) process.kill(-dev.pid);
  await exited;
  rmSync(data, { recursive: true, force: true });
}

async function until(check: () => Promise<boolean>, what: string, ms = STEP_MS) {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(1000)) if (await check().catch(() => false)) return;
  throw new Error(`Timed out waiting for ${what}.`);
}

/** Sends a message to the open task, or starts one from Home, then approves each ask until that run is done. */
async function send(page: Page, text: string) {
  const sent = Date.now();
  await page.getByPlaceholder(/Start a task|Reply/).fill(text);
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/t\//);
  const id = new URL(page.url()).pathname.split("/").pop();
  return {
    asked: () => until(() => page.getByRole("button", { name: "Deny" }).isVisible(), "an ask"),
    done: () =>
      until(async () => {
        const ask = page.getByRole("button", { name: /^(Run|Write|Edit|Approve)$/ });
        if (await ask.count()) await ask.last().click();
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
