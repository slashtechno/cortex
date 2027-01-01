import "@xterm/xterm/css/xterm.css";
import { Button, Group, Tabs, Text, useComputedColorScheme } from "@mantine/core";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal as Xterm } from "@xterm/xterm";
import { Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { IconButton } from "../components/ui.tsx";
import { terminalColours } from "../theme.ts";
import classes from "./box.module.css";

/** Terminals for quick commands, as tabs. They end when this leaves the page. */
export function Terminals({ box, folder }: { box: string; folder?: string }) {
  const [numbers, setNumbers] = useState([1]);
  const [open, setOpen] = useState(1);
  const add = (left: number[]) => {
    const next = Math.max(open, ...numbers) + 1;
    setNumbers([...left, next]);
    setOpen(next);
  };
  const close = (number: number) => {
    const left = numbers.filter((other) => other !== number);
    if (left.length === 0) return add([]); // there is always one to type in
    setNumbers(left);
    if (number === open) setOpen(left.at(-1)!);
  };
  return (
    <Tabs
      value={String(open)}
      onChange={(value) => setOpen(Number(value))}
      className={classes.whole}
      keepMounted
    >
      <Group gap={4} className={classes.bar} wrap="nowrap">
        <Tabs.List aria-label="Terminals" style={{ flexWrap: "nowrap" }}>
          {numbers.map((number) => (
            <Tabs.Tab key={number} value={String(number)} size="xs">
              {number}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <IconButton icon={Plus} label="New terminal" onClick={() => add(numbers)} />
        <span style={{ flex: 1 }} />
        <IconButton icon={X} label={`Close terminal ${open}`} onClick={() => close(open)} />
      </Group>
      {numbers.map((number) => (
        <Tabs.Panel key={number} value={String(number)} className={classes.pane}>
          <Terminal box={box} folder={folder} onEnd={() => close(number)} />
        </Tabs.Panel>
      ))}
    </Tabs>
  );
}

/** One shell in a box. first is typed for the user, who still presses Enter. */
export function Terminal(props: { box: string; folder?: string; first?: string; onEnd: () => void }) {
  const { box, folder, first } = props;
  const end = useRef(props.onEnd);
  end.current = props.onEnd;
  const place = useRef<HTMLDivElement>(null);
  const colours = terminalColours[useComputedColorScheme()];
  const shown = useRef<Xterm>(null);
  const [problem, setProblem] = useState<string>();
  const [round, setRound] = useState(0);

  useEffect(() => {
    const terminal = new Xterm({
      fontFamily: '"JetBrains Mono Variable", ui-monospace, monospace',
      fontSize: 13,
      minimumContrastRatio: 4.5, // programs choose colours for a dark screen
      cursorBlink: true,
    });
    shown.current = terminal;
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.loadAddon(new WebLinksAddon());
    terminal.open(place.current!);
    fit.fit();
    terminal.focus();

    const query = new URLSearchParams({ cols: String(terminal.cols), rows: String(terminal.rows) });
    if (folder) query.set("folder", folder);
    const socket = new WebSocket(`/api/boxes/${box}/terminal?${query}`);
    socket.binaryType = "arraybuffer";
    const tell = (message: object) =>
      socket.readyState === WebSocket.OPEN && socket.send(JSON.stringify(message));
    let typed = false;
    socket.onmessage = ({ data }) => {
      terminal.write(new Uint8Array(data));
      if (first && !typed) tell({ keys: first });
      typed = true;
    };
    socket.onclose = ({ code, reason }) =>
      code === 1000 ? end.current() : setProblem(reason || "The connection was lost.");
    terminal.onData((keys) => tell({ keys }));
    terminal.onResize(({ cols, rows }) => tell({ cols, rows }));
    // Behind another tab it has no size, and its shell keeps the one it had.
    const resizes = new ResizeObserver(() => place.current?.offsetWidth && fit.fit());
    resizes.observe(place.current!);
    return () => {
      resizes.disconnect();
      socket.onclose = null;
      socket.close();
      terminal.dispose();
    };
  }, [box, folder, first, round]);

  // By itself, so that another colour scheme does not end the shell. round makes a new terminal.
  useEffect(() => {
    if (shown.current) shown.current.options.theme = colours;
  }, [colours, round]);

  return (
    <div className={classes.whole}>
      {problem && (
        <Group gap="xs" p="xs" role="status">
          <Text size="sm">{problem}</Text>
          <Button
            size="xs"
            onClick={() => {
              setProblem(undefined);
              setRound(round + 1);
            }}
          >
            Start again
          </Button>
        </Group>
      )}
      <div ref={place} className={classes.terminal} style={{ background: colours.background }} />
    </div>
  );
}
