// One toast when the gateway serves a newer build than this tab runs: checked on focus, on return to the tab and on reconnect.
import { useEffect } from "react";
import { checkBuild } from "../lib/build.ts";
import { STORED, useStored } from "../lib/stored.ts";
import { useToast } from "./Toaster.tsx";

export function NewBuild() {
  const toast = useToast();
  const [out] = useStored(STORED.newBuild);
  useEffect(() => {
    if (out) toast.add({ title: "Cortex was updated.", timeout: 0, actionProps: { children: "Reload", onClick: () => location.reload() } });
  }, [out, toast]);
  useEffect(() => {
    const check = () => document.visibilityState === "visible" && void checkBuild();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return null;
}
