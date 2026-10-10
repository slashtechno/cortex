import { useEffect, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import type { Session } from "@cortex/shared";
import { setHeartbeat } from "../lib/chatActions.ts";
import { onEnter } from "../lib/keys.ts";
import { Field } from "./Field.tsx";
import { SettingSwitch } from "./SettingSwitch.tsx";
import { Button } from "./ui/button.tsx";
import { Input } from "./ui/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover.tsx";

function IntervalField({ session }: { session: Session }) {
  const [draft, setDraft] = useState(String(session.heartbeatIntervalMinutes));
  useEffect(() => setDraft(String(session.heartbeatIntervalMinutes)), [session.heartbeatIntervalMinutes]);

  async function commit() {
    const minutes = Math.floor(Number(draft));
    if (!Number.isFinite(minutes) || minutes < 1) return setDraft(String(session.heartbeatIntervalMinutes));
    if (minutes !== session.heartbeatIntervalMinutes) await setHeartbeat(session.id, session.heartbeatEnabled, minutes);
  }

  return (
    <Field label="Minutes between heartbeats">
      <Input
        type="number"
        min={1}
        inputMode="numeric"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={onEnter(() => void commit())}
        className="h-8 w-24"
      />
    </Field>
  );
}

/** Real-browser and heartbeat switches. A heartbeat continues an existing chat, so it appears once the chat exists. */
export function ChatOptions({
  session,
  realBrowser,
  onRealBrowser,
}: {
  session: Session | null;
  realBrowser: boolean;
  onRealBrowser: (enabled: boolean) => void;
}) {
  const active = realBrowser || !!session?.heartbeatEnabled;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant={active ? "default" : "outline"} size="sm" className="h-8 gap-1.5 px-2.5" aria-label="Chat options">
          <SlidersHorizontal className="size-3.5" />
          <span className="hidden sm:inline">Options</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="grid w-80 max-w-[calc(100vw-2rem)] gap-4">
        <SettingSwitch
          compact
          label="Use my browser"
          hint="Browser tools drive your own browser, with your logins. Its actions go through the approval mode."
          checked={realBrowser}
          onChange={onRealBrowser}
        />
        {session && (
          <div className="grid gap-3">
            <SettingSwitch
              compact
              label="Heartbeat"
              hint="Continues this chat on a timer with its full history. Skipped while the agent is working. Calls that need approval are denied."
              checked={session.heartbeatEnabled}
              onChange={(enabled) => setHeartbeat(session.id, enabled, session.heartbeatIntervalMinutes)}
            />
            <IntervalField session={session} />
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
