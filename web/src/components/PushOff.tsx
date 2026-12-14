// Home's one line when this device could get notifications but does not: Turn on, or hide it here for good.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellOff, X } from "lucide-react";
import { api } from "../lib/api.ts";
import { needsHomeScreen, pushSupported, subscribe } from "../lib/push.ts";
import { STORED, useStored } from "../lib/stored.ts";
import { FormError } from "./Form.tsx";

export function PushOff() {
  const qc = useQueryClient();
  const [hidden, setHidden] = useStored(STORED.pushOffHidden);
  // A browser that blocked the site cannot be turned on from here.
  const possible = pushSupported() && !needsHomeScreen() && Notification.permission !== "denied";
  const push = useQuery({ queryKey: ["push"], queryFn: api.push, enabled: possible && !hidden });
  const on = useMutation({ mutationFn: (key: string) => subscribe(key), onSuccess: (state) => qc.setQueryData(["push"], state) });
  if (!possible || hidden || !push.data || push.data.subscribed) return null;
  return (
    <div className="mb-6 md:pl-[var(--margin)]">
      <p className="flex items-center gap-2 text-2 text-ink-2">
        <BellOff size={14} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-3" />
        <span className="min-w-0 flex-1">Notifications are off on this device</span>
        <button
          type="button"
          onClick={() => push.data && on.mutate(push.data.publicKey)}
          disabled={on.isPending}
          className="press shrink-0 rounded-1 px-1.5 py-1 text-ink underline underline-offset-2 disabled:opacity-50"
        >
          {on.isPending ? "Turning on" : "Turn on"}
        </button>
        <button
          type="button"
          onClick={() => setHidden(true)}
          aria-label="Hide"
          title="Hide on this device"
          className="press inline-flex size-8 shrink-0 items-center justify-center rounded-1 text-ink-3"
        >
          <X size={14} strokeWidth={1.75} aria-hidden />
        </button>
      </p>
      <FormError error={on.error} />
    </div>
  );
}
