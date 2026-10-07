import { useRef } from "react";
import { Button } from "./ui/button.tsx";
import { Textarea } from "./ui/textarea.tsx";
import { SimpleTooltip } from "./ui/tooltip.tsx";
import { Paperclip } from "lucide-react";
import { onEnter } from "../lib/keys.ts";
import { ContextRing } from "./ContextIndicator.tsx";

export function Composer({
  inputRef,
  value,
  onChange,
  onSend,
  onStop,
  onAttach,
  onPaste,
  disabled,
  running,
  placeholder,
  sessionId,
  sessionStatus,
}: {
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (next: string) => void;
  onSend: () => void;
  onStop: () => void;
  onAttach: (files: File[]) => void;
  onPaste: (e: React.ClipboardEvent) => void;
  disabled: boolean;
  running: boolean;
  placeholder: string;
  sessionId: string | null;
  sessionStatus: string | undefined;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="flex items-end gap-2">
      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        multiple
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length) onAttach(files);
          e.target.value = "";
        }}
      />
      <SimpleTooltip label="Attach a file">
        <Button variant="outline" aria-label="Attach a file" onClick={() => fileInputRef.current?.click()} disabled={disabled}>
          <Paperclip className="h-4 w-4" />
        </Button>
      </SimpleTooltip>
      <Textarea
        ref={inputRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onEnter(onSend)}
        onPaste={onPaste}
        placeholder={placeholder}
        disabled={disabled}
      />
      {sessionId && sessionStatus && <ContextRing sessionId={sessionId} sessionStatus={sessionStatus} />}
      <Button onClick={onSend} disabled={disabled}>
        Send
      </Button>
      {running && (
        <Button variant="destructive" onClick={onStop}>
          Stop
        </Button>
      )}
    </div>
  );
}
