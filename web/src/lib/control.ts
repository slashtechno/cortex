// The looks shared by controls: text inputs, select triggers, text areas, chips, popups and the layer under a dialog.
import { cn } from "./cn.ts";

/** Every text input and select trigger. */
export const control = "h-9 w-full min-w-0 rounded-1 border border-rule-strong bg-raised px-2.5 text-3 text-ink outline-none placeholder:text-ink-3 focus:border-ink aria-[invalid=true]:border-fail";

/** The look of a multi-line text field. */
export const area =
  "min-h-20 w-full min-w-0 rounded-1 border border-rule-strong bg-raised px-2.5 py-2 text-3 text-ink outline-none placeholder:text-ink-3 focus:border-ink aria-[invalid=true]:border-fail";

/** The dimmed layer under a dialog. */
export const backdrop =
  "fixed inset-0 z-50 bg-[oklch(0_0_0/0.3)] transition-opacity duration-[var(--dur-sheet)] data-[ending-style]:opacity-0 data-[ending-style]:duration-[var(--dur-base)] data-[starting-style]:opacity-0";

/** A small framed button that names something open or choosable. */
export const chipClass =
  "press inline-flex h-8 max-w-full min-w-0 shrink-0 items-center gap-1.5 rounded-1 border border-rule px-2 text-2 text-ink-2 aria-pressed:bg-ink-wash aria-pressed:text-ink data-[popup-open]:bg-ink-wash";
/** A chip without a frame, for a bar that has its own, such as the composer's; it gives way when the bar is full. */
export const quietChipClass = cn(chipClass, "shrink border-0 text-left outline-none focus-visible:bg-ink-wash data-[disabled]:opacity-50 max-sm:px-1.5");

/** A surface that floats over the page: a menu, a dialog, a toast. */
export const floatClass = "rounded-2 border border-rule-strong bg-raised shadow-float";
/** The box of every menu, list and popover. */
export const popupClass = cn(floatClass, "outline-none transition-opacity duration-[var(--dur-fast)] ease-[var(--ease-out)] data-[ending-style]:opacity-0 data-[starting-style]:opacity-0");
