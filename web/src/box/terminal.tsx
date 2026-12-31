import "@xterm/xterm/css/xterm.css";
import { Group, Tabs, Text } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal as Xterm } from "@xterm/xterm";
import { Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { IconButton, Loaded } from "../components/ui.tsx";
import { api, queries, send, useAction } from "../lib/api.ts";
import classes from "./box.module.css";

/** The terminals of a session, or of the box itself. They run in the box until they are closed. */
export function Terminals({ box, owner, folder }: { box: string; owner: string; folder?: string }) {
  const key = ["terminals", box, owner];
  const list = useQuery({
    queryKey: key,
    queryFn: () => send(api.boxes[":box"].terminals[":owner"].$get({ param: { box, owner } })),
    staleTime: 0,
  });
  const [chosen, setChosen] = useState<number>();
  const [ends, setEnds] = useState(0); // so that a new shell takes the place of the last one
  const closed = (number: number) => {
    queries.setQueryData<number[]>(key, (numbers) => numbers?.filter((other) => other !== number));
    setChosen(undefined);
    setEnds((ends) => ends + 1);
  };
  const close = useAction(
    (number: number) =>
      send(
        api.boxes[":box"].terminals[":owner"][":number"].$delete({
          param: { box, owner, number: String(number) },
        }),
      ),
    { onSuccess: (_, number) => closed(number) },
  );
  return (
    <Loaded query={list}>
      {(running) => {
        // There is always one to type in. It starts once it is shown.
        const open = chosen ?? running[0] ?? 1;
        const numbers = [...new Set([...running, open])].sort((a, b) => a - b);
        const show = (number: number) => {
          queries.setQueryData(key, numbers); // the one being left is running by now
          setChosen(number);
        };
        return (
          <div className={classes.whole}>
            <Group gap={4} className={classes.terminalTabs} wrap="nowrap">
              <Tabs value={String(open)} onChange={(value) => show(Number(value))}>
                <Tabs.List aria-label="Terminals" style={{ flexWrap: "nowrap" }}>
                  {numbers.map((number) => (
                    <Tabs.Tab key={number} value={String(number)} size="xs">
                      {number}
                    </Tabs.Tab>
                  ))}
                </Tabs.List>
              </Tabs>
              <IconButton icon={Plus} label="New terminal" onClick={() => show(Math.max(...numbers) + 1)} />
              <span style={{ flex: 1 }} />
              <IconButton
                icon={X}
                label={`Close terminal ${open}`}
                onClick={() => close.mutate(open)}
                loading={close.isPending}
              />
            </Group>
            <Terminal
              key={`${open} ${ends}`}
              box={box}
              folder={folder}
              owner={owner}
              number={open}
              onEnd={() => closed(open)}
            />
          </div>
        );
      }}
    </Loaded>
  );
}

/** One of them. It goes on when this closes. first is typed for the user, who still presses Enter. */
export function Terminal(props: {
  box: string;
  owner: string;
  number: number;
  folder?: string;
  first?: string;
  onEnd: () => void;
}) {
  const { box, owner, number, folder, first } = props;
  const end = useRef(props.onEnd);
  end.current = props.onEnd;
  const typed = useRef(false);
  const place = useRef<HTMLDivElement>(null);
  const [problem, setProblem] = useState<string>();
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

    const size = new URLSearchParams({
      ...{ owner, number: String(number) },
      ...{ cols: String(terminal.cols), rows: String(terminal.rows) },
    });
    if (folder) size.set("folder", folder);
    const socket = new WebSocket(`/api/boxes/${box}/terminal?${size}`);
    socket.binaryType = "arraybuffer";
    const tell = (message: object) =>
      socket.readyState === WebSocket.OPEN && socket.send(JSON.stringify(message));
    socket.onmessage = ({ data }) => {
      terminal.write(new Uint8Array(data));
      if (first && !typed.current) {
        typed.current = true;
        tell({ keys: first });
      }
    };
    let retry: ReturnType<typeof setTimeout>;
    socket.onclose = ({ code, reason }) => {
      if (code === 1000) return end.current();
      setProblem(reason || "The connection was lost. Trying again.");
      retry = setTimeout(() => setRound((round) => round + 1), 3000);
    };
    socket.onopen = () => setProblem(undefined);
    terminal.onData((keys) => tell({ keys }));
    terminal.onResize(({ cols, rows }) => tell({ cols, rows }));
    const resizes = new ResizeObserver(() => fit.fit());
    resizes.observe(place.current!);
    return () => {
      clearTimeout(retry);
      resizes.disconnect();
      socket.onclose = null;
      socket.close();
      terminal.dispose();
    };
  }, [box, owner, number, folder, first, round]);

  return (
    <div className={classes.whole}>
      {problem && (
        <Text size="sm" p="xs" role="status">
          {problem}
        </Text>
      )}
      <div ref={place} className={classes.terminal} />
    </div>
  );
}
