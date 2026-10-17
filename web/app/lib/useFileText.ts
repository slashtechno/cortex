import { useEffect, useState } from "react";
import { errorMessage } from "./api.ts";
import { TEXT_LIMIT } from "./fileKind.ts";

/** A text file's contents, re-read when `version` changes. A change of `url` starts fresh, so use `key={url}` on the caller. */
export function useFileText(url: string, version: string, enabled: boolean) {
  const [file, setFile] = useState<{ text: string; truncated: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetch(url, { credentials: "include" })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = await res.text();
        if (cancelled) return;
        setFile({ text: body.slice(0, TEXT_LIMIT), truncated: body.length > TEXT_LIMIT });
        setError(null);
      })
      .catch((err) => !cancelled && setError(errorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [url, version, enabled]);
  return { file, error };
}
