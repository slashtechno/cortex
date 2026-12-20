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
  await settle.done();
  await (await send(page, "Restart the app so the change is live.")).done();
  await Bun.sleep(5000); // so the app row reads up a few seconds, not one
  await page.goto(`${CORE}/tasks`);
  await shoot(page, "tasks-apps");

  await page.goto(CORE);
  await (await send(page, "Every Friday at 17:00, list what changed in the splitter app this week, one line per change.")).done();
  await page.goto(`${CORE}/scheduled`);
  await shoot(page, "scheduled");
} catch (e) {
  const at = join(tmpdir(), "cortex-shots-failure.png");
  await page?.screenshot({ path: at, fullPage: true });
  console.error(`The page when it failed: ${at}`);
  throw e;
} finally {
  // The development box runs commands as host processes that outlive it.
  const jobs = page ? ((await (await page.request.get(`${CORE}/api/activity`)).json()) as { jobs: { id: string; state: string }[] }).jobs : [];
  for (const job of jobs.filter((j) => j.state === "running")) await page?.request.post(`${CORE}/api/jobs/${job.id}/stop`);
  const tasks = page ? ((await (await page.request.get(`${CORE}/api/tasks`)).json()) as TaskRow[]) : [];
  for (const task of tasks.filter((t) => t.status === "running" || t.status === "waiting")) await page?.request.post(`${CORE}/api/tasks/${task.id}/stop`);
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

async function shoot(page: Page, name: string) {
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(OUT, `${name}-${scheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
}
