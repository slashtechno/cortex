// Export a task: as Markdown with the parts chosen, or as JSON with everything.
import { useState } from "react";
import { api, type ExportFormat } from "../lib/api.ts";
import { Button, buttonClass, Checkbox, Dialog } from "./Form.tsx";
import { Segmented, type Segment } from "./Segmented.tsx";

const FORMATS: Segment<ExportFormat>[] = [
  { value: "md", label: "Markdown" },
  { value: "json", label: "JSON" },
];
const PARTS = [
  { key: "reasoning", label: "Reasoning" },
  { key: "tools", label: "Tool calls" },
] as const;

export function ExportDialog({ taskId, open, onOpenChange }: { taskId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [format, setFormat] = useState<ExportFormat>("md");
  const [include, setInclude] = useState({ reasoning: false, tools: false });
  const close = () => onOpenChange(false);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Export task">
      <div className="grid gap-4">
        <Segmented label="Format" value={format} options={FORMATS} onChange={setFormat} className="w-fit" />
        {format === "md" ? (
          <fieldset className="grid gap-3">
            <legend className="mb-2 text-2 text-ink-3">Messages and replies, and also:</legend>
            {PARTS.map((p) => (
              // biome-ignore lint/a11y/noLabelWithoutControl: Checkbox renders its control inside the label
              <label key={p.key} className="flex w-fit cursor-pointer items-center gap-3 text-3">
                <Checkbox label={p.label} checked={include[p.key]} onChange={(on) => setInclude({ ...include, [p.key]: on })} />
                {p.label}
              </label>
            ))}
          </fieldset>
        ) : (
          <p className="text-2 text-ink-3">Everything recorded, child tasks included, for debugging.</p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="quiet" onClick={close}>
            Cancel
          </Button>
          <a href={api.exportUrl(taskId, format, include)} download onClick={close} className={buttonClass("primary")}>
            Export
          </a>
        </div>
      </div>
    </Dialog>
  );
}
