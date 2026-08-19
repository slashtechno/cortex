import { useRef } from "react";
import { Button } from "./ui/button.tsx";
import { Textarea } from "./ui/textarea.tsx";
import { SimpleTooltip } from "./ui/tooltip.tsx";
import { Paperclip } from "lucide-react";

export function Composer({
  inputRef,
  value,
  onChange,
  onSend,
  onStop,
  onAttach,
  disabled,
  running,
  placeholder,
}: {
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (next: string) => void;
  onSend: () => void;
  onStop: () => void;
  onAttach: (file: File) => void;
  disabled: boolean;
  running: boolean;
  placeholder: string;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="flex items-end gap-2">
      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onAttach(file);
          e.target.value = "";
        }}
      />
      <SimpleTooltip label="Attach a file">
        <Button variant="outline" onClick={() => fileInputRef.current?.click()} disabled={disabled}>
          <Paperclip className="h-4 w-4" />
        </Button>
      </SimpleTooltip>
      <Textarea
        ref={inputRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            onSend();
          }
        }}
        placeholder={placeholder}
        disabled={disabled}
      />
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
