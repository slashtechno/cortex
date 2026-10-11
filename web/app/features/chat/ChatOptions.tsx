import { useEffect, useState } from "react";
import { CircleHelp, SlidersHorizontal } from "lucide-react";
import type { Session } from "@cortex/shared";
import { cn } from "../../lib/cn.ts";
import { setHeartbeat } from "../../lib/chatActions.ts";
import { onEnter } from "../../lib/keys.ts";
import { IconButton } from "../../components/IconButton.tsx";
import { Field } from "../../components/Field.tsx";
import { RealBrowserHelp } from "./RealBrowserHelp.tsx";
import { SettingSwitch } from "../../components/SettingSwitch.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover.tsx";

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
  const [helpOpen, setHelpOpen] = useState(false);
  return (
    <>
      <Popover>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className={cn("h-8 w-8 px-0", active ? "text-primary" : "text-muted-foreground")}
            aria-label="Chat options"
            title="Chat options"
          >
            <SlidersHorizontal className="size-4" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="grid w-80 max-w-[calc(100vw-2rem)] gap-4">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <SettingSwitch
                compact
                label="Use my browser"
                hint="Browser tools drive your own browser, with your logins. Its actions go through the approval mode."
                checked={realBrowser}
                onChange={onRealBrowser}
              />
            </div>
            <IconButton
              label="How to use your browser"
              className="text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={() => setHelpOpen(true)}
            >
              <CircleHelp className="size-4" />
            </IconButton>
          </div>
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
      <RealBrowserHelp open={helpOpen} onOpenChange={setHelpOpen} />
    </>
  );
}
