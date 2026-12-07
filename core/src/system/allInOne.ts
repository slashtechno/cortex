// `cortex all`: core as root, and the box daemon and the browser each under a uid of their own, with none of core's environment.
import { chmodSync, chownSync, lstatSync, mkdirSync, readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export type Account = { name: string; uid: number; gid: number; home: string };

// Only these reach another user's processes; a platform may inject secrets under any other name.
const KEEP = ["PATH", "LANG", "LC_ALL", "TZ", "TERM", "SSL_CERT_FILE"];

const privArgs = (u: Account) => [`--reuid=${u.uid}`, `--regid=${u.gid}`, "--clear-groups", "--no-new-privs", "--inh-caps=-all", "--bounding-set=-all", "--pdeathsig=TERM"];

/** The command prefix that runs a program as this account. */
export const asAccount = (u: Account) => ["setpriv", ...privArgs(u)];

/** An environment for this account: the kept variables, its home, and `extra`. */
export function accountEnv(u: Account, extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const k of KEEP) if (process.env[k]) env[k] = process.env[k]!;
  return { ...env, HOME: u.home, USER: u.name, ...extra };
}

/** An account from /etc/passwd; null when there is none. */
export function account(passwd: string, name: string): Account | null {
  const f = passwd
    .split("\n")
    .find((l) => l.startsWith(`${name}:`))
    ?.split(":");
  return f && f.length >= 6 ? { name, uid: Number(f[2]), gid: Number(f[3]), home: f[5]! } : null;
}

/** Why a process cannot be started as this account here, or null. Runs setpriv once for real, so a missing binary and a refused uid change both show. */
export function dropError(u: Account | null, name: string): string | null {
  if (!u || u.uid === 0) return `there is no non-root \`${name}\` user in /etc/passwd`;
  if (process.getuid?.() !== 0) return "core is not root, so it cannot start a process as another user";
  if (!Bun.which("setpriv")) return "`setpriv` (util-linux) is not installed";
  const r = Bun.spawnSync(["setpriv", ...privArgs(u), "sh", "-c", 'test "$(id -u)" = "$0"', String(u.uid)], { stdout: "ignore", stderr: "pipe" });
  return r.exitCode === 0 ? null : `setpriv could not drop to uid ${u.uid}: ${r.stderr.toString().trim() || `exit ${r.exitCode}`}`;
}

/**
 * The data folder for one volume shared by core and the box: core's files only core can read, and the box's root (`work`) beside them.
 * `work` is root's and sticky, so the box cannot rename or replace `work/skills`, which only core writes.
 */
export function prepareData(dataDir: string, workDir: string, skillsDir: string) {
  mkdirSync(dataDir, { recursive: true });
  chownSync(dataDir, 0, 0);
  // Others may pass through to `work` but not list or read anything else.
  chmodSync(dataDir, 0o711);
  for (const d of ["backups", "box", "tailscale"]) mkdirSync(join(dataDir, d), { recursive: true });
  for (const name of readdirSync(dataDir)) {
    const p = join(dataDir, name);
    if (p === workDir) continue;
    const s = lstatSync(p);
    if (!s.isSymbolicLink()) chmodSync(p, s.isDirectory() ? 0o700 : 0o600);
  }
  mkdirSync(workDir, { recursive: true });
  chownSync(workDir, 0, 0);
  chmodSync(workDir, 0o1777);
  mkdirSync(skillsDir, { recursive: true });
  chownSync(skillsDir, 0, 0);
  chmodSync(skillsDir, 0o755);
}

/** The uids listening on a TCP port, from /proc (both families); empty elsewhere. */
export async function listenerUids(port: number): Promise<number[]> {
  const hex = port.toString(16).toUpperCase().padStart(4, "0");
  const uids: number[] = [];
  for (const file of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    const text = await readFile(file, "utf8").catch(() => "");
    for (const line of text.split("\n").slice(1)) {
      const f = line.trim().split(/\s+/);
      // f[1] is local address:port, f[3] the state (0A: listening), f[7] the owner's uid.
      if (f[3] === "0A" && f[1]?.endsWith(`:${hex}`)) uids.push(Number(f[7]));
    }
  }
  return uids;
}

/** A port is the box's only when every socket listening on it belongs to the box's uid: core's own loopback ports never open as an app. */
export const boxOwnsPort =
  (uid: number, uids = listenerUids) =>
  async (port: number) => {
    const owners = await uids(port);
    return owners.length > 0 && owners.every((u) => u === uid);
  };

/** Starts the box daemon and starts it again whenever it exits, waiting longer after each quick exit. */
export function superviseBox(o: { user: Account; script: string; root: string; port: number; token: string }) {
  const env = accountEnv(o.user, { BOX_ROOT: o.root, BOX_BIND: "127.0.0.1", BOX_PORT: String(o.port), BOX_TOKEN: o.token, BOX_IN_CONTAINER: "1" });
  let delay = 1000;
  let stopped = false;
  let proc: ReturnType<typeof Bun.spawn> | null = null;
  const start = () => {
    const at = Date.now();
    proc = Bun.spawn([...asAccount(o.user), process.execPath, o.script], { env, cwd: o.root, stdout: "inherit", stderr: "inherit" });
    void proc.exited.then((code) => {
      if (stopped) return;
      delay = Date.now() - at > 60_000 ? 1000 : Math.min(delay * 2, 30_000);
      console.error(`core: the box exited (${code}); starting it again in ${delay / 1000} s`);
      setTimeout(start, delay);
    });
  };
  start();
  return () => {
    stopped = true;
    proc?.kill();
  };
}
