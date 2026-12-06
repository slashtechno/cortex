// The vault seals values at rest; app-only keys never reach the box; a command gets a shell secret only by naming it while it is switched on.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { createStore } from "../src/store/index.ts";
import { openVault, WrongVaultPassword } from "../src/vault/index.ts";
import { asked, cleanup, rig, settled, tempDir } from "./helpers.ts";

test("a value round-trips through the vault, the database holds only sealed text, and another password is refused", () => {
  const dir = tempDir();
  const store = createStore(join(dir, "cortex.db"));
  const vault = openVault(store, "one", 1000);
  const sealed = vault.seal("sk-very-secret");
  expect(sealed).not.toContain("sk-very-secret");
  expect(vault.open(sealed)).toBe("sk-very-secret");
  expect(vault.seal("sk-very-secret")).not.toBe(sealed);
  store.putSecret("API_TOKEN", sealed);
  store.close();

  const again = createStore(join(dir, "cortex.db"));
  expect(openVault(again, "one").open(again.secretByName("API_TOKEN")!.value)).toBe("sk-very-secret");
  expect(() => openVault(again, "two")).toThrow(WrongVaultPassword);
  const raw = again.db.query<{ value: string }, []>("SELECT value FROM secrets").get()!.value;
  expect(raw).not.toContain("very-secret");
  again.close();
  cleanup(dir);
});

const bash = (command: string, secrets?: string[]) => ({ tool: "bash", args: { command, ...(secrets ? { secrets } : {}) } });

test("provider keys and connection tokens never reach the box, and a shell secret is absent unless named", async () => {
  const r = rig([
    { text: "", calls: [bash("env")] },
    { text: "", calls: [bash("env", ["GH_TOKEN"])] },
    { text: "", calls: [{ tool: "bash", args: { command: "env", background: true, secrets: ["GH_TOKEN"] } }] },
    { text: "done" },
  ]);
  r.models.add({ kind: "ollama-cloud", name: "Cloud", url: "", apiKey: "ollama-cloud-key-123" });
  await r.connections.add({ name: "notes", url: "https://notes.example", auth: "token", token: "connection-token-456" });
  r.secrets.set("GH_TOKEN", "ghp-shell-789");
  r.secrets.set("OTHER", "other-000");
  r.secrets.setShell(r.store.secretByName("GH_TOKEN")!.id, true);
  r.secrets.setShell(r.store.secretByName("OTHER")!.id, true);
  const t = r.store.createTask({ model: "fake", mode: "auto" });
  r.store.createRule({ tool: "bash", pattern: null, verdict: "allow" });
  r.send(t.id, "go");
  await settled(r.store, t.id);

  const envs = [...r.box.execs.map((e) => e.env ?? {}), ...r.box.starts.map((s) => s.env ?? {})];
  expect(envs).toHaveLength(3);
  const all = JSON.stringify(envs);
  for (const appOnly of ["ollama-cloud-key-123", "connection-token-456", "other-000"]) expect(all).not.toContain(appOnly);
  expect(r.box.execs[0]!.env).toBeUndefined();
  expect(r.box.execs[1]!.env).toEqual({ GH_TOKEN: "ghp-shell-789" });
  expect(r.box.starts[0]!.env).toEqual({ GH_TOKEN: "ghp-shell-789" });
  r.close();
});

test("a secret that is switched off or missing is refused without running, and each use is recorded", async () => {
  let open!: () => void;
  const switched = new Promise<void>((res) => (open = res));
  const r = rig([
    { text: "", calls: [bash("deploy", ["DEPLOY_KEY"])] },
    { text: "", calls: [bash("deploy", ["NOPE"])] },
    { text: "", calls: [bash("deploy", ["DEPLOY_KEY"])], gate: switched },
    { text: "ok" },
  ]);
  r.secrets.set("DEPLOY_KEY", "dk-1");
  const id = r.store.secretByName("DEPLOY_KEY")!.id;
  expect(r.secrets.list()[0]).toMatchObject({ name: "DEPLOY_KEY", shell: false, uses: 0, lastUsedAt: null });
  const t = r.store.createTask({ model: "fake", mode: "auto" });
  r.store.createRule({ tool: "bash", pattern: "deploy", verdict: "allow" });
  r.send(t.id, "go");
  // The third step waits on the gate; it reads the switch only when its call runs.
  await asked(r.model, 3);
  expect(r.box.execs).toHaveLength(0);
  r.secrets.setShell(id, true);
  open();
  const v = await settled(r.store, t.id);
  const outputs = v.items.flatMap((i) => (i.kind === "tool" ? [i.output ?? ""] : []));
  expect(outputs[0]).toContain("NOT RUN");
  expect(outputs[0]).toContain("switched off");
  expect(outputs[1]).toContain("no secret named NOPE");
  expect(r.box.execs.map((e) => e.env)).toEqual([{ DEPLOY_KEY: "dk-1" }]);
  expect(r.secrets.list()[0]).toMatchObject({ uses: 1, lastUsedAt: expect.any(Number) });
  expect(r.secrets.uses(id)).toEqual([expect.objectContaining({ taskId: t.id, tool: "bash" })]);
  r.close();
});

test("secret names are checked, and the reviewer and the slip see names, never values", async () => {
  const r = rig([{ text: "", calls: [bash("gh repo clone a/b", ["GH_TOKEN"])] }, { text: "ok" }]);
  expect(() => r.secrets.set("PATH", "x")).toThrow("reserved");
  expect(() => r.secrets.set("CORTEX_X", "x")).toThrow("reserved");
  expect(() => r.secrets.set("has space", "x")).toThrow("letters");
  r.secrets.set("GH_TOKEN", "ghp-value");
  const t = r.store.createTask({ model: "fake", mode: "auto" });
  r.send(t.id, "go");
  await settled(r.store, t.id).catch(() => {});
  expect(r.reviewer.calls).toEqual([{ tool: "bash", kind: "shell", summary: "gh repo clone a/b", args: {}, secrets: ["GH_TOKEN"], asked: ["go"], folder: `projects/home/${t.id}` }]);
  expect(JSON.stringify(r.store.events(t.id))).not.toContain("ghp-value");
  r.close();
});
