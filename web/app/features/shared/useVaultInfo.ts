import { useCallback, useEffect, useState } from "react";
import type { VaultKeyInfo } from "@cortex/shared";
import { api } from "../../lib/api.ts";

/** The vault's key names with their command switch and last use. Values never reach the page. */
export function useVaultInfo() {
  const [keys, setKeys] = useState<VaultKeyInfo[] | null>(null);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      const res = await api.vault.$get();
      if (res.ok) {
        setKeys(((await res.json()) as { keys: VaultKeyInfo[] }).keys);
        setError("");
      } else setError("failed to load the vault");
    } catch {
      setError("failed to load the vault — check your connection");
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { keys, names: (keys ?? []).map((k) => k.name), error, refresh };
}
