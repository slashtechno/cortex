import { useEffect, useState } from "react";

const KEY = "cortex:home-seen";

function read(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function write(iso: string) {
  try {
    localStorage.setItem(KEY, iso);
  } catch {
    // Storage can be blocked; the list then shows nothing on the next visit.
  }
}

/** When this browser last left the Inbox page. Fixed for the visit, and moved to now when the visit ends. */
export function useLastVisit(): string | null {
  const [since] = useState(read);
  useEffect(() => {
    const mark = () => write(new Date().toISOString());
    window.addEventListener("pagehide", mark);
    return () => {
      window.removeEventListener("pagehide", mark);
      mark();
    };
  }, []);
  return since;
}
