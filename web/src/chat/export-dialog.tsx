import { Button, Checkbox, Group, Modal, Radio, Stack } from "@mantine/core";
import { useState } from "react";
import type { Session } from "../lib/api.ts";
import { printChat } from "./print.tsx";

/** Takes a chat out of Cortex: to read, to send to somebody, or to find out what went wrong. */
export function ExportDialog({ session, onClose }: { session: Session; onClose: () => void }) {
  const [format, setFormat] = useState("pdf");
  const [steps, setSteps] = useState(false);
  const run = async () => {
    if (format === "pdf") await printChat(session, steps);
    else location.href = `/api/sessions/${session.id}/export?format=${format}&steps=${steps}`;
    onClose();
  };
  return (
    <Modal opened onClose={onClose} title="Export">
      <Stack>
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
        <Group justify="flex-end" gap="xs">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="filled" onClick={run}>
            Export
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
