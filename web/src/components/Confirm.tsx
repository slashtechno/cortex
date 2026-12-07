// A confirmation that names exactly what it acts on: by default a destructive one, by its ownership path.
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { useState, type ReactElement, type ReactNode } from "react";
import { cn } from "../lib/cn.ts";

export function Confirm(o: {
  trigger?: ReactElement;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  title: string;
  path: string;
  detail: string;
  action: string;
  /** `primary` for a confirmation that runs something rather than removes it. */
  tone?: "danger" | "primary";
  onConfirm: () => Promise<void>;
  children?: ReactNode;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <AlertDialog.Root
      {...(o.open !== undefined ? { open: o.open } : {})}
      onOpenChange={(open) => {
        setError(null);
        o.onOpenChange?.(open);
      }}
    >
      {o.trigger && <AlertDialog.Trigger render={o.trigger} />}
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-50 bg-[oklch(0_0_0/0.3)] transition-opacity duration-[var(--dur-sheet)] data-[ending-style]:opacity-0 data-[ending-style]:duration-[var(--dur-base)] data-[starting-style]:opacity-0" />
        <AlertDialog.Popup className="fixed top-1/2 left-1/2 z-50 w-[min(28rem,calc(100vw-2rem))] -translate-1/2 rounded-2 border border-rule-strong bg-raised p-5 shadow-float transition-[opacity,scale] duration-[var(--dur-sheet)] ease-[var(--ease-out)] data-[ending-style]:scale-96 data-[ending-style]:opacity-0 data-[ending-style]:duration-[var(--dur-base)] data-[starting-style]:scale-96 data-[starting-style]:opacity-0">
          <AlertDialog.Title className="text-4 font-semibold">{o.title}</AlertDialog.Title>
          <p className="mt-2 font-mono text-1 break-all text-ink-3">{o.path}</p>
          <AlertDialog.Description className="mt-2 text-3 text-ink-2">{o.detail}</AlertDialog.Description>
          {o.children}
          {error && (
            <p role="alert" className="mt-3 text-2 text-fail">
              {error}
            </p>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialog.Close className="press h-9 rounded-1 px-3 text-3 text-ink-2">Cancel</AlertDialog.Close>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await o.onConfirm();
                  o.onOpenChange?.(false);
                } catch (e) {
                  setError(e instanceof Error ? e.message : String(e));
                } finally {
                  setBusy(false);
                }
              }}
              className={cn("h-9 rounded-1 px-3 text-3 font-medium text-paper disabled:opacity-50", o.tone === "primary" ? "bg-ink" : "bg-fail")}
            >
              {o.action}
            </button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
