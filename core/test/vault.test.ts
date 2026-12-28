// The vault seals values at rest under a key in one place; provider keys and connection tokens never reach the box; commands get their project's variables.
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
  store.putVariable("API_TOKEN", sealed);
  store.close();

  const again = createStore(join(dir, "cortex.db"));
  expect(openVault(again, "one").open(again.variables()[0]!.value)).toBe("sk-very-secret");
  expect(() => openVault(again, "two")).toThrow(WrongSecretsKey);
  const raw = again.db.query<{ value: string }, []>("SELECT value FROM variables").get()!.value;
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
  at();
  const made = readFileSync(file, "utf8");
  at();
  expect(readFileSync(file, "utf8")).toBe(made);
  // A variable that opens nothing, with no file that does: refused, and the file is left as it was.
  writeFileSync(file, "not the key");
  expect(() => at("wrong")).toThrow(SecretsKeyRefused);
  expect(() => at()).toThrow(SecretsKeyRefused);
  expect(readFileSync(file, "utf8")).toBe("not the key");
  writeFileSync(file, made);
  // The variable arrives: everything moves under it and the file goes.
  expect(at("from env")).toMatchObject({ notes: [expect.stringContaining("now CORTEX_SECRETS_KEY")] });
  expect(existsSync(file)).toBe(false);
  // A stale file beside a variable that opens the data is removed.
  writeFileSync(file, "stale");
  expect(at("from env")).toMatchObject({ notes: [expect.stringContaining("Removed")] });
  expect(existsSync(file)).toBe(false);
  // Without the variable and without the file, nothing is generated over data that has a key.
  expect(() => at()).toThrow(SecretsKeyRefused);
  expect(existsSync(file)).toBe(false);
  cleanup(dir);
});

test("moving to the variable seals every saved key and token again, and forgetting drops them all", async () => {
  await using r = rig([]);
  const file = join(r.dir, "secrets-key");
  writeFileSync(file, "test vault password");
  r.models.add({ kind: "ollama-cloud", name: "Cloud", url: "", apiKey: "provider-key" });
  await r.connections.add({ name: "notes", url: "https://notes.example", headers: { "X-Key": "connection-token" } });
  r.variables.set("GH_TOKEN", "shell-secret");
  r.store.setHome({ totpSecret: r.vault.seal("totp-secret"), totpOn: 1, vapid: r.vault.seal("vapid-key"), vapidPublic: "pub", searchKey: r.vault.seal("search-key") });
  const moved = resolveKey({ store: r.store, env: "new key", file, iterations: 1000 }).vault;
  const h = r.store.home();
  const sealed = [r.store.providers().find((p) => p.name === "Cloud")!.apiKey!, r.store.connections()[0]!.credentials!, r.store.variables()[0]!.value, h.totpSecret!, h.vapid!, h.searchKey!];
  expect(sealed.map((v) => moved.open(v))).toEqual(["provider-key", JSON.stringify({ headers: { "X-Key": "connection-token" } }), "shell-secret", "totp-secret", "vapid-key", "search-key"]);
  expect(() => openVault(r.store, "test vault password")).toThrow(WrongSecretsKey);

  expect(r.store.forgetSealed()).toEqual({ providers: 1, connections: 1, variables: 1, twoFactor: true, funnel: false });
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
  expect(() => resolveKey({ store: r.store, env: "a fresh key", file, iterations: 1000 })).not.toThrow();
});

const bash = (command: string, more: Record<string, unknown> = {}) => ({ tool: "bash", args: { command, ...more } });

test("every command gets its project's variables and is told their names; provider keys, connection tokens and another project's variables stay in core", async () => {
  await using r = rig([{ text: "", calls: [bash("env")] }, { text: "", calls: [bash("env", { background: true })] }, { text: "", calls: [bash("serve", { name: "site" })] }, { text: "done" }]);
  r.models.add({ kind: "ollama-cloud", name: "Cloud", url: "", apiKey: "ollama-cloud-key-123" });
  await r.connections.add({ name: "notes", url: "https://notes.example", headers: { "X-Key": "connection-token-456" } });
  const garden = await r.projects.create("Garden");
  r.variables.set("GH_TOKEN", "ghp-shell-789");
  r.variables.setProjects(r.variables.set("DEPLOY_KEY", "deploy-000"), [garden.id]);
  const t = r.store.createTask({ model: "fake", mode: "auto" });
  r.store.createRule({ tool: "bash", pattern: null, verdict: "allow" });
  r.send(t.id, "go");
  await settled(r.store, t.id);
  expect([...r.box.execs, ...r.box.starts].map((x) => x.env)).toEqual([{ GH_TOKEN: "ghp-shell-789" }, { GH_TOKEN: "ghp-shell-789" }, { GH_TOKEN: "ghp-shell-789", PORT: expect.any(String) }]);
  const log = JSON.stringify(r.store.events(t.id));
  expect(log).toContain("GH_TOKEN");
  for (const hidden of ["ghp-shell-789", "DEPLOY_KEY"]) expect(log).not.toContain(hidden);
  // A new project gets what Uncategorized has, and replacing a value keeps where it is available.
  const shed = await r.projects.create("Shed");
  r.variables.set("DEPLOY_KEY", "deploy-111");
  expect([r.variables.names(shed.id), r.variables.env(garden.id)]).toEqual([["GH_TOKEN"], { DEPLOY_KEY: "deploy-111", GH_TOKEN: "ghp-shell-789" }]);
});

test("a variable cannot take a name the shell or the box uses", async () => {
  await using r = rig([]);
  for (const name of ["PATH", "CORTEX_X", "BASH_ENV"]) expect(() => r.variables.set(name, "x")).toThrow("reserved");
  expect(() => r.variables.set("has space", "x")).toThrow("letters");
});
