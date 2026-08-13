// PID bookkeeping only, for the "spawn a process that outlives the turn"
// primitive. Deliberately no listing/naming/reverse-proxy/TTL here — that's
// left for a self-authored skill later, per the plan's minimal-built-in-surface
// principle. This registry just lets /kill/:id find the right child process.

const registry = new Map<string, Bun.Subprocess>();

export function register(id: string, proc: Bun.Subprocess): void {
  registry.set(id, proc);
}

export function get(id: string): Bun.Subprocess | undefined {
  return registry.get(id);
}

export function unregister(id: string): void {
  registry.delete(id);
}
