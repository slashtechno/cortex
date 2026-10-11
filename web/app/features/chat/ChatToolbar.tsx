import type { ChatView, Session } from "@cortex/shared";
import { applySettings, type ChatDraft } from "../../lib/chatActions.ts";
import { SegmentedControl } from "../../components/SegmentedControl.tsx";
import { ChatOptions } from "./ChatOptions.tsx";
import { ContextRing } from "./ContextRing.tsx";
import { ModelPopover } from "./ModelPopover.tsx";

/** The chat's settings under the message box: approval mode, model, options and the context ring. */
export function ChatToolbar({
  session,
  draft,
  onDraft,
  view,
  working,
}: {
  session: Session | null;
  // Settings for a chat that does not exist yet; `onDraft` changes them.
  draft: ChatDraft | null;
  onDraft: (patch: Partial<ChatDraft>) => void;
  view: ChatView | null;
  working: boolean;
}) {
  const settings = session ?? draft;
  if (!settings) return null;
  const set = (patch: Partial<ChatDraft>) => (session ? void applySettings(session.id, patch) : onDraft(patch));

  return (
    <div className="flex items-center gap-1">
      <SegmentedControl
        compact
        label="Approval mode"
        value={settings.mode}
        onChange={(mode) => set({ mode })}
        options={[
          { value: "strict", label: "Strict", hint: "Asks before every shell command and write." },
          { value: "auto", label: "Auto", hint: "A model decides which calls ask you. It is not a security boundary." },
        ]}
      />
      <ModelPopover value={settings} disabled={working} onChange={set} />
      <ChatOptions session={session} realBrowser={settings.realBrowserEnabled} onRealBrowser={(on) => set({ realBrowserEnabled: on })} />
      {session && view && <ContextRing sessionId={session.id} view={view} working={working} className="ml-auto" />}
    </div>
  );
}
