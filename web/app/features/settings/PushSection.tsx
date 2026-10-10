import { usePush } from "../../lib/push.ts";
import { FormSection } from "../../components/FormSection.tsx";
import { SettingSwitch } from "../../components/SettingSwitch.tsx";

const UNAVAILABLE = {
  unsupported: "This browser or address cannot receive push notifications. They need HTTPS or localhost, and on iOS the app added to the Home Screen.",
  blocked: "Notifications are blocked for this site in the browser settings.",
} as const;

/** Push notices on this device, for approvals waiting and failed scheduled tasks. */
export function PushSection() {
  const { state, error, enable, disable } = usePush();
  const unavailable = state === "unsupported" || state === "blocked" ? UNAVAILABLE[state] : null;
  return (
    <FormSection
      title="Push notifications"
      description="Shows a notification on this device when a chat is waiting for approval or reports it is blocked, and when a scheduled task fails. Each browser turns this on for itself."
      error={error}
    >
      {unavailable ? (
        <p className="text-sm text-muted-foreground">{unavailable}</p>
      ) : (
        <SettingSwitch label="Notify this device" checked={state === "on"} disabled={state === "loading"} onChange={(on) => (on ? enable() : disable())} />
      )}
    </FormSection>
  );
}
