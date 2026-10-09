// Runs a chat whose command is still working, announces it, and waits to be killed. Used by crash.test.ts.
import { callBash, makeRig, MODEL, say, until } from "./helpers.ts";

const rig = await makeRig([callBash("sleep 60"), say("unused")], { dir: process.argv[2]! });
const id = await rig.runtime.create({ sessionId: "crash-s1", model: MODEL });
await rig.runtime.submit(id, { text: "go", requestId: "c1", whenBusy: "steer" });
await until(() => rig.runtime.view(id), (v) => v.items.some((i) => i.kind === "tool" && i.status === "running"));
console.log(`ready ${id}`);
await new Promise(() => {});
