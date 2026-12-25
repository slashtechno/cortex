// At most three toasts in a polite live region, bottom of the screen; they fade and rise 4px.
import { iconClass } from "./Form.tsx";
import { Toast } from "@base-ui/react/toast";
import { useMemo } from "react";
import { CircleX, X } from "lucide-react";
import { cn } from "../lib/cn.ts";
import { floatClass } from "../lib/control.ts";
import { errorText } from "../lib/format.ts";

/** `add` shows a toast; `failed(title)` handles an error with one. The library's own object is new with every toast, so an effect that adds one and depends on it would never end. */
export function useToast() {
  const { add } = Toast.useToastManager();
  return useMemo(() => ({ add, failed: (title: string) => (e: unknown) => void add({ title, description: errorText(e), type: "error" }) }), [add]);
}

function List() {
  const { toasts, close } = Toast.useToastManager();
  return toasts.map((t) => (
    <Toast.Root
      key={t.id}
      toast={t}
      className={cn(
        floatClass,
        "flex items-start gap-2 px-3 py-2.5 text-3",
        "transition-[opacity,translate] duration-[var(--dur-toast)] ease-[var(--ease-out)] data-[ending-style]:pointer-events-none data-[ending-style]:opacity-0 data-[ending-style]:duration-[var(--dur-base)] data-[starting-style]:translate-y-1 data-[starting-style]:opacity-0",
      )}
    >
      {t.type === "error" && <CircleX size={16} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0 text-fail" />}
      <div className="min-w-0 flex-1">
        <Toast.Title className="text-3 text-ink" />
        <Toast.Description className="text-2 text-ink-2" />
      </div>
      {t.actionProps && (
        <Toast.Action onClick={() => close(t.id)} className="press -my-1 inline-flex h-7 pointer-coarse:h-8 shrink-0 items-center rounded-1 bg-ink px-2.5 text-2 font-medium text-paper" />
      )}
      <Toast.Close aria-label="Dismiss" className={cn(iconClass("sm"), "-m-1 text-ink-3")}>
        <X size={14} strokeWidth={1.75} aria-hidden />
      </Toast.Close>
    </Toast.Root>
  ));
}

export function Toaster() {
  return (
    <Toast.Portal>
      <Toast.Viewport className="fixed right-4 bottom-[calc(7rem+var(--keyboard)+var(--safe-bottom))] left-4 z-50 flex flex-col-reverse gap-2 sm:left-auto sm:w-[22rem]">
        <List />
      </Toast.Viewport>
    </Toast.Portal>
  );
}
