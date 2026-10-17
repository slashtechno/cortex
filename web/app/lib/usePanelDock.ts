import { useCallback, useState } from "react";
import { useMediaQuery } from "./useMediaQuery.ts";

export type Dock = "top" | "side";
const KEY = "panelDock";

export function readDock(): Dock {
  try {
    return localStorage.getItem(KEY) === "side" ? "side" : "top";
  } catch {
    return "top";
  }
}

/** Where chat panels sit: a band above the transcript or a column beside it. Narrow screens always use the band. */
export function usePanelDock() {
  const [dock, setDockState] = useState<Dock>(readDock);
  const wide = useMediaQuery("(min-width: 1280px)");
  const setDock = useCallback((next: Dock) => {
    setDockState(next);
    try {
      localStorage.setItem(KEY, next);
    } catch {
      // The choice lasts for this page view only.
    }
  }, []);
  return { dock, setDock, side: dock === "side" && wide };
}
