const formatter = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

// Terse "Aug 19, 7:00 AM" in the viewer's local time zone, not the raw ISO
// string a timestamp comes over the wire as.
export function formatDateTime(iso: string): string {
  return formatter.format(new Date(iso));
}
