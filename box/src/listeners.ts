// Every listening TCP port in the box with its process and owner, read from /proc (Linux only; elsewhere the list is empty).
import { readFile, readdir, readlink } from "node:fs/promises";
import type { Listener, Owner } from "@cortex/shared";

const LISTEN = "0A";

// /proc/net/tcp6 stores each 32-bit word of the address in host (little-endian) byte order.
/** A /proc/net address in hex as an IP. */
export function address(hex: string): string {
  const bytes = hex.match(/../g)!.map((b) => parseInt(b, 16));
  const words: number[][] = [];
  for (let i = 0; i < bytes.length; i += 4) words.push(bytes.slice(i, i + 4).reverse());
  const flat = words.flat();
  if (flat.length === 4) return flat.join(".");
  const groups = Array.from({ length: 8 }, (_, i) => ((flat[2 * i]! << 8) | flat[2 * i + 1]!).toString(16));
  // RFC 5952: the longest run of two or more zero groups becomes "::".
  let best = [-1, 0];
  for (let i = 0; i < 8; ) {
    let j = i;
    while (j < 8 && groups[j] === "0") j++;
    if (j - i > best[1]! && j - i > 1) best = [i, j - i];
    i = j === i ? i + 1 : j;
  }
  if (best[0]! < 0) return `[${groups.join(":")}]`;
  return `[${groups.slice(0, best[0]).join(":")}::${groups.slice(best[0]! + best[1]!).join(":")}]`;
}

async function sockets(file: string): Promise<{ port: number; address: string; inode: string }[]> {
  const text = await readFile(file, "utf8").catch(() => "");
  return text
    .split("\n")
    .slice(1)
    .map((l) => l.trim().split(/\s+/))
    .filter((f) => f[3] === LISTEN)
    .map((f) => {
      const [ip, port] = f[1]!.split(":");
      return { port: parseInt(port!, 16), address: address(ip!), inode: f[9]! };
    });
}

async function socketPids(): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const pids = (await readdir("/proc").catch(() => [])).filter((d) => /^\d+$/.test(d));
  await Promise.all(
    pids.map(async (pid) => {
      const fds = await readdir(`/proc/${pid}/fd`).catch(() => []);
      for (const fd of fds) {
        const m = (await readlink(`/proc/${pid}/fd/${fd}`).catch(() => "")).match(/^socket:\[(\d+)\]$/);
        if (m && !out.has(m[1]!)) out.set(m[1]!, Number(pid));
      }
    }),
  );
  return out;
}

// Commands run with their owner in the environment, so the tag survives a daemon restart.
async function ownerOf(pid: number): Promise<Owner | null> {
  const env = await readFile(`/proc/${pid}/environ`, "utf8").catch(() => "");
  const vars = new Map(env.split("\0").map((kv) => [kv.slice(0, kv.indexOf("=")), kv.slice(kv.indexOf("=") + 1)] as const));
  const taskId = vars.get("CORTEX_TASK_ID");
  const projectId = vars.get("CORTEX_PROJECT_ID");
  const jobId = vars.get("CORTEX_JOB_ID");
  return taskId && projectId ? { taskId, projectId, ...(jobId ? { jobId } : {}) } : null;
}

const loopback = (address: string) => address.startsWith("127.") || address === "[::1]";

/** The user's ports: never the daemon's own, nor a loopback one no task started, such as Docker's resolver on 127.0.0.11. */
export const shown = (l: Listener, selfPid: number) => l.pid !== selfPid && !(loopback(l.address) && !l.owner);

export async function listeners(): Promise<Listener[]> {
  if (process.platform !== "linux") return [];
  const all = [...(await sockets("/proc/net/tcp")), ...(await sockets("/proc/net/tcp6"))];
  const pids = await socketPids();
  const seen = new Set<string>();
  const out: Listener[] = [];
  for (const s of all) {
    const key = `${s.address}:${s.port}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const pid = pids.get(s.inode) ?? null;
    const l: Listener = { port: s.port, address: s.address, pid, owner: pid ? await ownerOf(pid) : null };
    if (shown(l, process.pid)) out.push(l);
  }
  return out.sort((a, b) => a.port - b.port);
}
