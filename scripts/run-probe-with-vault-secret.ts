// Throwaway bootstrap — decrypts exactly one vault secret (LLM_API_KEY) and
// forwards it into probe-ollama-native-toolcalls.ts's env as OLLAMA_TOKEN.
// Never logs the value; only used to spawn the child process's env.
import { getVaultSecret } from "../app/src/vault/vault.ts";

const key = await getVaultSecret("LLM_API_KEY");
if (!key) {
  console.error("LLM_API_KEY not found in vault.");
  process.exit(1);
}

const child = Bun.spawn(["bun", "run", "scripts/probe-ollama-native-toolcalls.ts"], {
  env: { ...process.env, OLLAMA_TOKEN: key },
  stdio: ["inherit", "inherit", "inherit"],
});
process.exit(await child.exited);
