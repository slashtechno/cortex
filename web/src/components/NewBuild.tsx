// One toast when the gateway serves a newer build than this tab runs: checked on focus, on return to the tab and on reconnect.
import { useEffect } from "react";
import { checkBuild, onNewBuild } from "../lib/build.ts";
import { useToast } from "./Toaster.tsx";

export function NewBuild() {
  const toast = useToast();
  useEffect(() => {
    const check = () => document.visibilityState === "visible" && void checkBuild();
    const off = onNewBuild(() => toast.add({ title: "Cortex was updated.", timeout: 0, actionProps: { children: "Reload", onClick: () => location.reload() } }));
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      off();
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [toast]);
  return null;
}
