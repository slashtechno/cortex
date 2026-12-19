// Home's one line when this device could get notifications but does not: Turn on, or hide it here for good.
import { BellOff, X } from "lucide-react";
import { needsHomeScreen, pushSupported, usePush } from "../lib/push.ts";
import { STORED, useStored } from "../lib/stored.ts";
import { FormError, IconButton } from "./Form.tsx";

export function PushOff() {
  const [hidden, setHidden] = useStored(STORED.pushOffHidden);
  // A browser that blocked the site cannot be turned on from here.
  const possible = pushSupported() && !needsHomeScreen() && Notification.permission !== "denied";
  const { state, toggle } = usePush(possible && !hidden);
  if (!possible || hidden || !state.data || state.data.subscribed) return null;
  return (
    <div className="mb-6 md:pl-[var(--margin)]">
      <p className="flex items-center gap-2 text-2 text-ink-2">
        <BellOff size={14} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-3" />
        <span className="min-w-0 flex-1">Notifications are off on this device</span>
        <button
          type="button"
          onClick={() => toggle.mutate(true)}
          disabled={toggle.isPending}
          className="press hit shrink-0 rounded-1 px-1.5 py-1 text-ink underline underline-offset-2 disabled:opacity-50"
        >
          {toggle.isPending ? "Turning on" : "Turn on"}
        </button>
        <IconButton icon={X} label="Hide on this device" onClick={() => setHidden(true)} className="text-ink-3" />
      </p>
      <FormError error={toggle.error} />
    </div>
  );
}
