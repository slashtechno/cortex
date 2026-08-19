import { Button } from "./ui/button.tsx";
import { MODES } from "../lib/modes.ts";

// The basic/ask/dangerous button row — identical between the default-mode
// setting and a single session's mode override, only the click handler and
// current value differ.
export function ModePicker({
  mode,
  onChange,
  disabled,
}: {
  mode: string | null;
  onChange: (next: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="mb-3 flex gap-2">
      {MODES.map((m) => (
        <Button
          key={m.id}
          disabled={disabled ?? mode === null}
          variant={mode === m.id ? "default" : "outline"}
          size="sm"
          onClick={() => onChange(m.id)}
          title={m.hint}
        >
          {m.label}
        </Button>
      ))}
    </div>
  );
}
