// Starts a call that never finishes, says so, and waits to be killed with SIGKILL. Used by crash.test.ts.
import { pendingAction, rig, until, waiting } from "./helpers.ts";

const [dir, scenario] = process.argv.slice(2) as [string, "safe" | "unsafe"];
const hang = () => new Promise<never>(() => {});
const call = scenario === "safe" ? { tool: "read", args: { path: "notes.txt" } } : { tool: "bash", args: { command: "sleep 60; echo done >> log" } };
const r = rig([{ text: "", calls: [call] }], { dir, exec: hang });
if (scenario === "safe") r.box.fs = hang as typeof r.box.fs;
const t = r.store.createTask({ model: "fake" });
r.send(t.id, "go");
if (scenario === "unsafe") r.runner.decide(pendingAction(await waiting(r.store, t.id)), "approve");
await until(r.store, t.id, (v) => v.items.some((i) => i.kind === "tool" && i.state === "running"), "the call to start");
console.log(`ready ${t.id}`);
await hang();
