// The vault seals values at rest under a key in one place; app-only keys never reach the box; a command gets a shell secret only by naming it.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { createStore } from "../src/store/index.ts";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { openVault, resolveKey, SecretsKeyRefused, WrongSecretsKey } from "../src/vault/index.ts";
import { cleanup, rig, settled, tempDir } from "./helpers.ts";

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
  expect(() => openVault(again, "two")).toThrow(WrongSecretsKey);
  const raw = again.db.query<{ value: string }, []>("SELECT value FROM secrets").get()!.value;
  expect(raw).not.toContain("very-secret");
  again.close();
  cleanup(dir);
});

test("the secrets key is in one place: the variable wins and removes a file, a fresh folder alone gets a file, and a refusal writes none", () => {
  const dir = tempDir();
  const file = join(dir, "secrets-key");
  const at = (env?: string) => {
    const store = createStore(join(dir, "cortex.db"));
    try {
      return resolveKey({ store, env, file, iterations: 1000 });
    } finally {
      store.close();
    }
  };
  // Fresh, no variable: a file is made, and it is the key from then on.
  expect(at().inData).toBe(true);
  const made = readFileSync(file, "utf8");
  expect(at().inData).toBe(true);
  expect(readFileSync(file, "utf8")).toBe(made);
  // A variable that opens nothing, with no file that does: refused, and the file is left as it was.
  writeFileSync(file, "not the key");
  expect(() => at("wrong")).toThrow(SecretsKeyRefused);
  expect(() => at()).toThrow(SecretsKeyRefused);
  expect(readFileSync(file, "utf8")).toBe("not the key");
  writeFileSync(file, made);
  // The variable arrives: everything moves under it and the file goes.
  expect(at("from env")).toMatchObject({ inData: false, notes: [expect.stringContaining("now CORTEX_SECRETS_KEY")] });
  expect(existsSync(file)).toBe(false);
  // A stale file beside a variable that opens the data is removed.
  writeFileSync(file, "stale");
  expect(at("from env")).toMatchObject({ inData: false, notes: [expect.stringContaining("Removed")] });
  expect(existsSync(file)).toBe(false);
  // Without the variable and without the file, nothing is generated over data that has a key.
  expect(() => at()).toThrow(SecretsKeyRefused);
  expect(existsSync(file)).toBe(false);
  cleanup(dir);
});

test("moving to the variable seals every saved key and token again, and forgetting drops them all", async () => {
  const r = rig([]);
  const file = join(r.dir, "secrets-key");
  writeFileSync(file, "test vault password");
  r.models.add({ kind: "ollama-cloud", name: "Cloud", url: "", apiKey: "provider-key" });
  await r.connections.add({ name: "notes", url: "https://notes.example", headers: { "X-Key": "connection-token" } });
  r.secrets.set("GH_TOKEN", "shell-secret");
  r.store.setHome({ totpSecret: r.vault.seal("totp-secret"), totpOn: 1, vapid: r.vault.seal("vapid-key"), vapidPublic: "pub", searchKey: r.vault.seal("search-key") });
  const moved = resolveKey({ store: r.store, env: "new key", file, iterations: 1000 }).vault;
  const h = r.store.home();
  const sealed = [r.store.providers().find((p) => p.name === "Cloud")!.apiKey!, r.store.connections()[0]!.credentials!, r.store.secretByName("GH_TOKEN")!.value, h.totpSecret!, h.vapid!, h.searchKey!];
  expect(sealed.map((v) => moved.open(v))).toEqual(["provider-key", JSON.stringify({ headers: { "X-Key": "connection-token" } }), "shell-secret", "totp-secret", "vapid-key", "search-key"]);
  expect(() => openVault(r.store, "test vault password")).toThrow(WrongSecretsKey);

  expect(r.store.forgetSealed()).toEqual({ providers: 1, connections: 1, secrets: 1, twoFactor: true, funnel: false });
  const after = r.store.home();
  expect([r.store.providers().find((p) => p.name === "Cloud")!.apiKey, r.store.connections()[0]!.credentials, after.totpSecret, after.vapid, after.searchKey, after.vaultSalt]).toEqual([
    null,
    null,
    null,
    null,
    null,
    null,
  ]);
  expect(r.store.connections()[0]!.status).toBe("needs_auth");
  expect(resolveKey({ store: r.store, env: "a fresh key", file, iterations: 1000 }).inData).toBe(false);
  r.close();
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
  await r.connections.add({ name: "notes", url: "https://notes.example", headers: { "X-Key": "connection-token-456" } });
  r.secrets.set("GH_TOKEN", "ghp-shell-789");
  r.secrets.set("OTHER", "other-000");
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

test("a missing secret is refused without running, a stored one reaches the command that names it, and each use is recorded", async () => {
  const r = rig([{ text: "", calls: [bash("deploy", ["NOPE"])] }, { text: "", calls: [bash("deploy", ["DEPLOY_KEY"])] }, { text: "ok" }]);
  r.secrets.set("DEPLOY_KEY", "dk-1");
  const id = r.store.secretByName("DEPLOY_KEY")!.id;
  expect(r.secrets.list()[0]).toMatchObject({ name: "DEPLOY_KEY", uses: 0, lastUsedAt: null });
  const t = r.store.createTask({ model: "fake", mode: "auto" });
  r.store.createRule({ tool: "bash", pattern: "deploy", verdict: "allow" });
  r.send(t.id, "go");
  const v = await settled(r.store, t.id);
  const outputs = v.items.flatMap((i) => (i.kind === "tool" ? [i.output ?? ""] : []));
  expect(outputs[0]).toContain("NOT RUN");
  expect(outputs[0]).toContain("no secret named NOPE");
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
