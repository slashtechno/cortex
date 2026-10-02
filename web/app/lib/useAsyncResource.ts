import { useEffect, useRef, useState } from "react";
import { errorMessage } from "./api.ts";

/**
 * Loads a resource on mount, whenever `reloadKey` changes, and on `reload()`. Data is cleared when
 * `scopeKey` (e.g. the session id) changes, so a list never shows the previous scope's rows.
 */
export function useAsyncResource<T>(load: () => Promise<T>, scopeKey: unknown, reloadKey?: unknown) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadRef = useRef(load);
  loadRef.current = load;
  const [manual, setManual] = useState(0);

  useEffect(() => {
    setData(null);
    setError(null);
  }, [scopeKey]);

  useEffect(() => {
    let cancelled = false;
    loadRef
      .current()
      .then((next) => {
        if (cancelled) return;
        setData(next);
        setError(null);
      })
      .catch((err) => !cancelled && setError(errorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [scopeKey, reloadKey, manual]);

  return { data, error, reload: () => setManual((n) => n + 1) };
}
