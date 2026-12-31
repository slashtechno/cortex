import "@xterm/xterm/css/xterm.css";
import { Button, Group, Text } from "@mantine/core";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal as Xterm } from "@xterm/xterm";
import { useEffect, useRef, useState } from "react";
import classes from "./box.module.css";

/** A shell in the box. first is typed for the user, who still presses Enter. */
export function Terminal({ box, folder, first }: { box: string; folder?: string; first?: string }) {
  const place = useRef<HTMLDivElement>(null);
  const [ended, setEnded] = useState<string>();
  const [round, setRound] = useState(0);

  useEffect(() => {
    const terminal = new Xterm({
      fontFamily: '"JetBrains Mono Variable", ui-monospace, monospace',
      fontSize: 13,
      theme: { background: "#131416", foreground: "#e6e7ea" },
      cursorBlink: true,
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(place.current!);
    fit.fit();
    terminal.focus();

    const size = new URLSearchParams({ cols: String(terminal.cols), rows: String(terminal.rows) });
    if (folder) size.set("folder", folder);
    const socket = new WebSocket(`/api/boxes/${box}/terminal?${size}`);
    socket.binaryType = "arraybuffer";
    const tell = (message: object) =>
      socket.readyState === WebSocket.OPEN && socket.send(JSON.stringify(message));
    let typed = false;
    socket.onmessage = ({ data }) => {
      terminal.write(new Uint8Array(data));
      if (first && !typed) {
        typed = true;
        tell({ keys: first });
      }
    };
    socket.onclose = ({ reason }) => setEnded(reason || "The terminal has ended.");
    terminal.onData((keys) => tell({ keys }));
    terminal.onResize(({ cols, rows }) => tell({ cols, rows }));
    const resizes = new ResizeObserver(() => fit.fit());
    resizes.observe(place.current!);
    return () => {
      resizes.disconnect();
      socket.onclose = null;
      socket.close();
      terminal.dispose();
    };
  }, [box, folder, first, round]);

  return (
    <div className={classes.whole}>
      {ended && (
        <Group p="xs" justify="space-between">
          <Text size="sm">{ended}</Text>
          <Button
            size="xs"
            onClick={() => {
              setEnded(undefined);
              setRound(round + 1);
            }}
          >
            Open a new one
          </Button>
        </Group>
      )}
      <div ref={place} className={classes.terminal} />
    </div>
  );
}
