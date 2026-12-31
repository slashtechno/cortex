// What can be connected. The web app shows this list.
export type Kind = "mail" | "calendar";

/** Where a mail account lives, as host or host:port. */
type Servers = { imap: string; smtp: string };

type Service = { name: string; kind: Kind; help: string; servers?: Servers };

export const services: Service[] = [
  {
    name: "Gmail",
    kind: "mail",
    help: "Create an app password at myaccount.google.com/apppasswords.",
    servers: { imap: "imap.gmail.com", smtp: "smtp.gmail.com" },
  },
  {
    name: "iCloud Mail",
    kind: "mail",
    help: "Create an app-specific password at account.apple.com.",
    servers: { imap: "imap.mail.me.com", smtp: "smtp.mail.me.com" },
  },
  {
    name: "Fastmail",
    kind: "mail",
    help: "Create an app password in Fastmail's settings, under Privacy & Security.",
    servers: { imap: "imap.fastmail.com", smtp: "smtp.fastmail.com" },
  },
  { name: "Other mail", kind: "mail", help: "The servers are in your provider's help, under IMAP." },
  {
    name: "Calendar link",
    kind: "calendar",
    help: "A private link ending in .ics. Google Calendar calls it the secret address in iCal format.",
  },
];
