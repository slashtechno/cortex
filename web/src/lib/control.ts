// The looks shared by controls: text inputs, select triggers, text areas and the layer under a dialog.

/** Every text input and select trigger. */
export const control = "h-9 w-full min-w-0 rounded-1 border border-rule-strong bg-raised px-2.5 text-3 text-ink outline-none placeholder:text-ink-3 focus:border-ink aria-[invalid=true]:border-fail";

/** The look of a multi-line text field. */
export const area =
  "min-h-20 w-full min-w-0 rounded-1 border border-rule-strong bg-raised px-2.5 py-2 text-3 text-ink outline-none placeholder:text-ink-3 focus:border-ink aria-[invalid=true]:border-fail";

/** The dimmed layer under a dialog. */
export const backdrop =
  "fixed inset-0 z-50 bg-[oklch(0_0_0/0.3)] transition-opacity duration-[var(--dur-sheet)] data-[ending-style]:opacity-0 data-[ending-style]:duration-[var(--dur-base)] data-[starting-style]:opacity-0";
