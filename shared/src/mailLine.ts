// A mail search result as one line, written by the mail adapter and read back by the web app to name a message by sender and subject.

export type MailLine = { id: string; date: string; from: string; subject: string; state: string };

export const MAIL_LINE_FIELDS = "id | date | from | subject | state";
const SEP = " | ";

/** A header as one field: a decoded newline or "|" in a sender's name or a subject cannot start a line or field of its own. */
const field = (v: string) => v.replace(/[\s|]+/g, " ").trim();

export const mailLine = (m: MailLine) => [m.id, m.date, m.from, m.subject, m.state].map(field).join(SEP);

/** Null for any line that is not a result, such as the heading. */
export function parseMailLine(line: string): MailLine | null {
  const parts = line.split(SEP);
  if (parts.length !== 5 || !/^\S+@\S+$/.test(parts[0]!)) return null;
  const [id, date, from, subject, state] = parts as [string, string, string, string, string];
  return { id, date, from, subject, state };
}
