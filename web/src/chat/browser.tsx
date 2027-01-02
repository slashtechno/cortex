import { Text } from "@mantine/core";
import { useEffect, useState } from "react";
import { isBusy } from "../components/session-dot.tsx";
import { Empty } from "../components/ui.tsx";
import type { Session } from "../lib/api.ts";
import classes from "./chat.module.css";

/** The box's browser, live while the agent uses it. After that the last picture stays until the page is left. */
export function Browser({ session }: { session: Session }) {
  const { id } = session;
  const working = isBusy(session);
  const [picture, setPicture] = useState<string>();
  const [address, setAddress] = useState("");
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!working) return;
    const socket = new WebSocket(`/api/sessions/${id}/browser?${round}`);
    let again: ReturnType<typeof setTimeout>;
    socket.onmessage = ({ data }) => {
      if (typeof data === "string") setAddress(JSON.parse(data).address);
      else setPicture(URL.createObjectURL(data));
    };
    socket.onclose = () => {
      again = setTimeout(() => setRound((round) => round + 1), 2000);
    };
    return () => {
      socket.onclose = null;
      socket.close();
      clearTimeout(again);
    };
  }, [id, working, round]);

  useEffect(() => () => URL.revokeObjectURL(picture ?? ""), [picture]);

  if (!picture) return <Empty>The box's browser shows here while the agent uses it.</Empty>;
  return (
    <div className={classes.browser}>
      <img src={picture} alt="The page the agent is on" />
      <Text size="sm" truncate title={address}>
        {working ? address : `The agent is done. It was on ${address}`}
      </Text>
    </div>
  );
}
