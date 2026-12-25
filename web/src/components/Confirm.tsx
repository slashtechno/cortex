// A confirmation that names exactly what it acts on: by default a destructive one, by its ownership path.
import { useMutation } from "@tanstack/react-query";
import { AlertDialog } from "@base-ui/react/alert-dialog";
import type { ReactElement, ReactNode } from "react";
import { cn } from "../lib/cn.ts";
import { backdrop, floatClass } from "../lib/control.ts";
import { buttonClass, FormError } from "./Form.tsx";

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
  const confirm = useMutation({ mutationFn: o.onConfirm, onSuccess: () => o.onOpenChange?.(false) });
  return (
    <AlertDialog.Root
      {...(o.open !== undefined ? { open: o.open } : {})}
      // Closed part way, it could be opened and confirmed a second time.
      onOpenChange={(open, details) => {
        if (confirm.isPending) return details.cancel();
        confirm.reset();
        o.onOpenChange?.(open);
      }}
    >
      {o.trigger && <AlertDialog.Trigger render={o.trigger} />}
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={backdrop} />
        <AlertDialog.Popup
          className={cn(
            floatClass,
            "fixed top-1/2 left-1/2 z-50 w-[min(28rem,calc(100vw-2rem))] -translate-1/2 p-5 transition-[opacity,scale] duration-[var(--dur-sheet)] ease-[var(--ease-out)] data-[ending-style]:scale-96 data-[ending-style]:opacity-0 data-[ending-style]:duration-[var(--dur-base)] data-[starting-style]:scale-96 data-[starting-style]:opacity-0",
          )}
        >
          <AlertDialog.Title className="text-4 font-semibold">{o.title}</AlertDialog.Title>
          <p className="mt-2 max-h-32 overflow-y-auto font-mono text-1 wrap-anywhere text-ink-3">{o.path}</p>
          <AlertDialog.Description className="mt-2 text-3 text-ink-2">{o.detail}</AlertDialog.Description>
          {o.children}
          <FormError error={confirm.error} className="mt-3" />
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialog.Close disabled={confirm.isPending} className={buttonClass("quiet")}>
              Cancel
            </AlertDialog.Close>
            <button type="button" disabled={confirm.isPending} onClick={() => confirm.mutate()} className={cn(buttonClass("primary"), o.tone !== "primary" && "bg-fail")}>
              {o.action}
            </button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
