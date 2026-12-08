import { useQuery } from "@tanstack/react-query";
import { api } from "./api.ts";

// Clock times for posts and schedules, in the browser's zone and on a 24-hour clock like the server's schedule text.
const hm = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const dayHm = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** "14:02" today, "Mon 7 Dec, 14:02" on another day. */
export function clock(at: number, now = Date.now()): string {
  return new Date(at).toDateString() === new Date(now).toDateString() ? hm.format(at) : dayHm.format(at);
}

export const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The server's time zone: the one chosen in Settings, else its own. */
export const useZoneState = () => useQuery({ queryKey: ["timezone"], queryFn: api.timeZone, staleTime: Infinity });
