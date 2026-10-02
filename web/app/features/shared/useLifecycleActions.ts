import { useCallback } from "react";
import { extractError } from "../../lib/api.ts";

/**
 * Runs one row action (approve, delete, ...), reports a failure through `setError`, and always
 * refreshes so the list reflects the server. Resolves to whether the call succeeded.
 */
export function useLifecycleActions(refresh: () => Promise<void>, setError: (message: string) => void) {
  return useCallback(
    async (label: string, call: () => Promise<Response>): Promise<boolean> => {
      setError("");
      let ok = false;
      try {
        const res = await call();
        ok = res.ok;
        if (!ok) setError(await extractError(res, `${label} failed`));
      } catch {
        setError(`${label} failed — check your connection`);
      }
      await refresh().catch(() => {});
      return ok;
    },
    [refresh, setError]
  );
}
