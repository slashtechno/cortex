import { Button, Code, List, Stack, Text } from "@mantine/core";
import { Download, Globe } from "lucide-react";
import type { Connection } from "../lib/api.ts";
import type { ConnectionKind } from "./fields.tsx";

/** The user's own browser. */
export const browser: ConnectionKind = {
  icon: Globe,
  name: "My browser",
  about: ({ browser }) => (browser!.connected ? "Connected" : "Not connected"),
  Add: () => null,
  Edit: Pairing,
};

/** How to connect the extension, and then how to use it. */
export function Pairing({ connection }: { connection: Connection }) {
  const address = `/api/connections/${connection.id}/extension?${new URLSearchParams({ cortex: location.origin })}`;
  const download = (
    <Button component="a" href={address} size="xs" leftSection={<Download size={14} />}>
      Download
    </Button>
  );
  if (connection.browser?.connected)
    return (
      <Stack gap="xs">
        <Text size="sm">
          Connected. Now ask an agent for something on a site where you are signed in. If the chat asks for
          the site, allow it with the Cortex button in that browser.
        </Text>
        <Text size="sm">To install the extension again: {download}</Text>
      </Stack>
    );
  return (
    <Stack gap="xs">
      <Text size="sm">In Chrome, Edge, Brave or a browser like them, on a computer:</Text>
      <List type="ordered" size="sm" spacing={6}>
        <List.Item>Download the extension. {download}</List.Item>
        <List.Item>
          Open <Code>chrome://extensions</Code>, turn on Developer mode, and drop the zip file on that page.
          Then delete the file: it is the key to this connection.
        </List.Item>
        <List.Item>
          Click the puzzle piece beside the address bar and pin Cortex, so that you see its button.
        </List.Item>
      </List>
      <Text size="sm" c="dimmed">
        Waiting for the browser. Once set up, it connects whenever it is open.
      </Text>
    </Stack>
  );
}
