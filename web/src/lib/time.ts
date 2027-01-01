/** Where this browser is, by the name it uses. */
export const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto", style: "short" });
const units = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
] as const;

/** "5 min. ago" for something recent, a date for the rest. */
export function when(time: number) {
  const difference = time - Date.now();
  if (Math.abs(difference) > 6 * 86_400_000)
    return new Date(time).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  const [unit, length] = units.find(([, size]) => Math.abs(difference) >= size) ?? units[2];
  return relative.format(Math.round(difference / length), unit);
}

export const fullTime = (time: number, timeZone?: string) =>
  new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short", timeZone });
