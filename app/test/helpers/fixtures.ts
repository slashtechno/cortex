// Shared fixtures for tests that use the common DB (see ../setup.ts).
import { afterEach } from "bun:test";

const { createSession, getSession, setConversationId, cacheStatus } = await import("../../src/db/sessions.ts");
const { deleteJob } = await import("../../src/scheduler/jobs.ts");

type SessionOverrides = Partial<Parameters<typeof createSession>[0]>;

// A session row with a conversation id, as if the runtime had created it.
export function makeSession(overrides: SessionOverrides = {}) {
  const s = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash", ...overrides });
  setConversationId(s.id, `conv-${s.id}`);
  return s;
}

export const setStatus = (id: string, status: Parameters<typeof cacheStatus>[1], error?: string) => cacheStatus(id, status, error);

export function findTool<T extends { name: string }>(tools: readonly T[], name: string): T {
  const tool = tools.find((t) => t.name === name);
  if (!tool) throw new Error(`no such tool: ${name}`);
  return tool;
}

export async function waitForStatus(sessionId: string, statuses: string[], timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = getSession(sessionId)?.status;
    if (status && statuses.includes(status)) return status;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`session ${sessionId} did not reach ${statuses.join("|")}; is ${getSession(sessionId)?.status}`);
}

// Jobs registered here are deleted after each test, even when an assertion fails first.
const trackedJobs: string[] = [];
afterEach(() => {
  for (const id of trackedJobs.splice(0)) deleteJob(id);
});
export function trackJob<T extends { id: string }>(job: T): T {
  trackedJobs.push(job.id);
  return job;
}

