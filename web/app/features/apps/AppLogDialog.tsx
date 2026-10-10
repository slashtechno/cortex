import { useEffect, useState } from "react";
import { api } from "../../lib/api.ts";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog.tsx";

/** The last lines of an app's log, reloaded every few seconds while open. */
export function AppLogDialog({ appId, onClose }: { appId: string | null; onClose: () => void }) {
  const [text, setText] = useState("");

  useEffect(() => {
    if (!appId) return;
    let alive = true;
    const load = async () => {
      try {
        const res = await api.apps[":id"].log.$get({ param: { id: appId } });
        if (alive && res.ok) setText((await res.json()).text);
      } catch {
        // The next tick retries.
      }
    };
    setText("");
    void load();
    const timer = setInterval(load, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [appId]);

  return (
    <Dialog open={appId !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Log</DialogTitle>
          <DialogDescription>The last 200 lines of output.</DialogDescription>
        </DialogHeader>
        <pre className="max-h-[60vh] overflow-auto rounded-md border bg-muted/40 p-3 text-xs whitespace-pre-wrap break-words">{text || "No output yet."}</pre>
      </DialogContent>
    </Dialog>
  );
}
