// A confirmation that names exactly what it acts on: by default a destructive one, by its ownership path.
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { useState, type ReactElement, type ReactNode } from "react";
import { cn } from "../lib/cn.ts";
import { backdrop } from "../lib/control.ts";
import { buttonClass, errorText } from "./Form.tsx";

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
        <AlertDialog.Backdrop className={backdrop} />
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
            <AlertDialog.Close className={buttonClass("quiet")}>Cancel</AlertDialog.Close>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await o.onConfirm();
                  o.onOpenChange?.(false);
                } catch (e) {
                  setError(errorText(e));
                } finally {
                  setBusy(false);
                }
              }}
              className={cn(buttonClass("primary"), o.tone !== "primary" && "bg-fail")}
            >
              {o.action}
            </button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
