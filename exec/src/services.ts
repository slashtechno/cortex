import { closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import readLastLines from "read-last-lines";
import { dirname } from "node:path";
import { killGroup } from "./run.ts";

// Long-running processes the app asks for by slug (hosted mini-apps). They live in this process's memory: a box restart
// ends them, and the app starts the ones it still wants.
interface Service {
  proc: Bun.Subprocess;
  startedAt: number;
  exitCode: number | null;
}

export interface ServiceInfo {
  slug: string;
  running: boolean;
  pid: number;
  startedAt: number;
  exitCode: number | null;
}

interface StartRequest {
  slug: string;
  command: string;
  cwd: string;
  // Stdout and stderr are appended here.
  logPath: string;
}

const services = new Map<string, Service>();
const STOP_GRACE_MS = 3000;

export function startService(req: StartRequest): void {
  if (services.get(req.slug)?.exitCode === null) throw new Error(`${req.slug} is already running`);
  mkdirSync(dirname(req.logPath), { recursive: true });
  const fd = openSync(req.logPath, "a");
  const service = { startedAt: Date.now(), exitCode: null } as Service;
  service.proc = Bun.spawn(["bash", "-c", req.command], { cwd: req.cwd, stdout: fd, stderr: fd, detached: true });
  closeSync(fd);
  service.proc.exited.then((code) => (service.exitCode = code));
  services.set(req.slug, service);
}

export async function stopService(slug: string): Promise<void> {
  const service = services.get(slug);
  if (!service || service.exitCode !== null) return;
  killGroup(service.proc);
  const gone = await Promise.race([service.proc.exited.then(() => true), Bun.sleep(STOP_GRACE_MS).then(() => false)]);
  if (!gone) {
    try {
      process.kill(-service.proc.pid, "SIGKILL");
    } catch {
      service.proc.kill("SIGKILL");
    }
    await service.proc.exited;
  }
}

export function listServices(): ServiceInfo[] {
  return [...services].map(([slug, s]) => ({ slug, running: s.exitCode === null, pid: s.proc.pid, startedAt: s.startedAt, exitCode: s.exitCode }));
}

export async function tailLog(logPath: string, lines: number): Promise<string> {
  if (!existsSync(logPath)) return ""; // not started yet
  return (await readLastLines.read(logPath, lines)).trimEnd();
}
