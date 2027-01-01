import { Checkbox, Radio, Stack } from "@mantine/core";
import { useState } from "react";
import { FormDialog } from "../components/dialogs.tsx";
import type { Session } from "../lib/api.ts";
import { printChat } from "./print.tsx";

/** Takes a chat out of Cortex: to read, to send to somebody, or to find out what went wrong. */
export function ExportDialog({ session, onClose }: { session: Session; onClose: () => void }) {
  const [format, setFormat] = useState("pdf");
  const [steps, setSteps] = useState(false);
  return (
    <FormDialog
      title="Export"
      button="Export"
      onClose={onClose}
      onSubmit={async () => {
        if (format === "pdf") await printChat(session, steps);
        else location.href = `/api/sessions/${session.id}/export?format=${format}&steps=${steps}`;
      }}
    >
      <Radio.Group value={format} onChange={setFormat} aria-label="Format">
        <Stack gap="sm">
          <Radio
            value="pdf"
            label="PDF"
            description="To send to somebody. Choose “Save as PDF” when printing."
          />
          <Radio value="markdown" label="Markdown" description="Text to keep or to edit." />
          <Radio value="json" label="Everything" description="Every detail, for finding a problem." />
        </Stack>
      </Radio.Group>
      {format !== "json" && (
        <Checkbox
          label="Include commands and other steps"
          checked={steps}
          onChange={(event) => setSteps(event.currentTarget.checked)}
        />
      )}
    </FormDialog>
  );
}
