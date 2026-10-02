import { useCallback, useEffect, useState } from "react";
import { api, extractError } from "../../lib/api.ts";

/**
 * Loads the config once and saves partial updates. `save` resolves to whether it succeeded;
 * the server replies with the full merged config, which becomes the new value.
 */
export function useConfigSection<T>(failMessage = "failed to save") {
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.config
      .$get()
      .then(async (r) => {
        if (r.ok) setValue((await r.json()) as T);
        else setError(await extractError(r, "failed to load settings"));
      })
      .catch(() => setError("failed to load settings — check your connection"));
  }, []);

  const save = useCallback(
    async (patch: Record<string, unknown>): Promise<boolean> => {
      setError("");
      try {
        const res = await api.config.$patch({ json: patch });
        if (!res.ok) {
          setError(await extractError(res, failMessage));
          return false;
        }
        setValue((await res.json()) as T);
        return true;
      } catch {
        setError(`${failMessage} — check your connection`);
        return false;
      }
    },
    [failMessage]
  );

  return { value, save, error };
}
