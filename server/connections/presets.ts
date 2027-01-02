// What can be connected. The web app shows this list.
export type PresetKind = "mail" | "calendar" | "browser" | "mcp";

/** Where a mail account lives, as host or host:port. */
type Servers = { imap: string; smtp: string };

export type Preset = {
  name: string;
  kind: PresetKind;
  help: string;
  servers?: Servers;
  /** The address of an MCP server, and whether it takes a token instead of a sign-in on its own page. */
  url?: string;
  token?: boolean;
};

export const presets: Preset[] = [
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
  {
    name: "Other mail",
    kind: "mail",
    help: "Create one in your provider's settings, or use your password if it has none. Its help lists the servers, under IMAP.",
  },
  {
    name: "Calendar link",
    kind: "calendar",
    help: "A private link ending in .ics. Google Calendar calls it the secret address in iCal format.",
  },
  { name: "Your own browser", kind: "browser", help: "" },
  { name: "Notion", kind: "mcp", url: "https://mcp.notion.com/mcp", help: "" },
  { name: "Linear", kind: "mcp", url: "https://mcp.linear.app/mcp", help: "" },
  { name: "Todoist", kind: "mcp", url: "https://ai.todoist.net/mcp", help: "" },
  {
    name: "GitHub",
    kind: "mcp",
    url: "https://api.githubcopilot.com/mcp/",
    token: true,
    help: "Create a personal access token at github.com/settings/personal-access-tokens.",
  },
  {
    name: "Exa web search",
    kind: "mcp",
    url: "https://mcp.exa.ai/mcp",
    help: "Optional. With a free key from dashboard.exa.ai/api-keys you get a limit of your own.",
  },
  { name: "Other MCP server", kind: "mcp", help: "Leave empty to sign in on the server's own page." },
];
