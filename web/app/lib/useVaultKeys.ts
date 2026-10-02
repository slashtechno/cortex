import { useCallback, useEffect, useState } from "react";
import { api } from "./api.ts";

/** Names of the secrets stored in the vault (never their values). */
export function useVaultKeys() {
  const [keys, setKeys] = useState<string[]>([]);
  const refresh = useCallback(async () => {
    const res = await api.vault.$get();
    if (res.ok) setKeys((await res.json()).keys);
  }, []);
  useEffect(() => {
    refresh();
  }, [refresh]);
  return { keys, refresh };
}
