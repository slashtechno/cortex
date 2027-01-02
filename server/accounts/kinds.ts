// Where models come from, and which agent runs them. To add an agent, add an entry to "services": it needs no code.
import { home } from "../boxes/shell.ts";

const oncePerBox = "Sign in once in each box, when a session there first uses it.";

export const kinds = {
  // inBox means that the agent is signed in to in each box. Otherwise the account has a key or an address.
  claude: { engine: "claude", inBox: true, about: `Runs in Claude Code. ${oncePerBox}` },
  anthropic: { engine: "claude", inBox: false, about: "Runs in Claude Code." },
  openai: { engine: "agent", inBox: false, about: "" },
  agent: { engine: "agent", inBox: true, about: oncePerBox },
} as const;

export type Kind = keyof typeof kinds;

/**
 * What installs an agent in a box, starts it there with the Agent Client Protocol, and signs in to it. They are
 * commands for a shell and can use $CORTEX_ACCOUNT, the account's own folder. What starts it can also use
 * $CORTEX_MODELS and $CORTEX_TOKEN, an address and pass where Cortex adds the account's key, $CORTEX_MODEL, and
 * $CORTEX_REVIEWER, the model that checks commands.
 */
export type AgentCommands = {
  install: string;
  command: string;
  sign_in: string;
  /** Empty if it has no such command, or one that asks questions. */
  sign_out: string;
  /** Which of its own modes are Cortex's Ask and Auto. Empty if it has none: then the user chooses among its own. */
  ask_mode: string;
  auto_mode: string;
};

export type Service = {
  name: string;
  group: string;
  kind: Kind;
  url: string;
  /** What the agent is called, and what to know before adding the account. */
  agent?: string;
  about?: string;
  /** It lets another model check commands in Auto: $CORTEX_REVIEWER. */
  reviewer?: true;
} & Partial<AgentCommands>;

/** In a folder of Cortex's, which its agents have in their PATH. The user's own copies stay as they are. */
const npm = (packages: string) =>
  `npm install --silent --no-fund --no-audit -g --prefix ~/.cortex/tools ${packages}`;

/** Memories are in Cortex, and it asks about its own tools itself. */
const codexConfig = {
  // Or it asks questions only in its plan mode. It is unfinished in Codex, which would warn about that in every chat.
  features: { memories: false, default_mode_request_user_input: true },
  suppress_unstable_features_warning: true,
  mcp_servers: { cortex: { default_tools_approval_mode: "approve" } },
};

/** OpenCode with a folder of its own, and with what opencode/index.js adds. service is the one all its models are from. */
function openCode(service = "", providers = {}) {
  const config = {
    autoupdate: false,
    automations: false, // schedules and memories are in Cortex, where the user sees them
    experimental: { home_memory: false },
    // Turns off its scripts that call tools, which would hide the tools of Cortex.
    permissions: [{ action: "execute", resource: "*", effect: "deny" }],
    plugins: [
      { package: "{env:HOME}/.cortex/opencode", options: { service, reviewer: "{env:CORTEX_REVIEWER}" } },
    ],
    providers,
  };
  return {
    agent: "OpenCode",
    reviewer: true as const,
    install: npm("@opencode/cli@2.7.0"),
    command: `OPENCODE_DB="$CORTEX_ACCOUNT/opencode.db" OPENCODE_CONFIG_DIR="$CORTEX_ACCOUNT" OPENCODE_CONFIG_CONTENT='${JSON.stringify(config)}' opencode acp`,
    sign_in:
      'OPENCODE_DB="$CORTEX_ACCOUNT/opencode.db" OPENCODE_CONFIG_DIR="$CORTEX_ACCOUNT" opencode auth login',
    ask_mode: "ask",
    auto_mode: "auto",
  };
}

const model = { capabilities: { tools: true, input: ["text", "image"] } };
const throughCortex = { baseURL: "{env:CORTEX_MODELS}", apiKey: "{env:CORTEX_TOKEN}" };

/** With an API key. OpenCode knows the models of a service by its id. Of another server it is told those in use. */
const withKey = (id?: string) =>
  openCode(
    id ?? "cortex",
    id
      ? { [id]: { settings: throughCortex } }
      : {
          cortex: {
            package: "@opencode/ai/providers/openai-compatible",
            settings: throughCortex,
            models: { "{env:CORTEX_MODEL}": model, "{env:CORTEX_REVIEWER}": model },
          },
        },
  );

/** What the user can add. Each fills in what is known about it. */
export const services: Service[] = [
  { name: "Claude", group: "A plan you pay for", kind: "claude", url: "" },
  {
    name: "ChatGPT",
    group: "A plan you pay for",
    kind: "agent",
    url: "",
    agent: "Codex",
    about: "Allow device codes in ChatGPT's security settings first.",
    install: npm("@openai/codex@0.180.0 @agentclientprotocol/codex-acp@2.18.0"),
    command: `CODEX_HOME="$CORTEX_ACCOUNT" CODEX_CONFIG='${JSON.stringify(codexConfig)}' codex-acp`,
    sign_in: 'CODEX_HOME="$CORTEX_ACCOUNT" codex login --device-auth',
    sign_out: 'CODEX_HOME="$CORTEX_ACCOUNT" codex logout',
    ask_mode: "read-only",
    auto_mode: "agent",
  },
  {
    name: "Antigravity",
    group: "A plan you pay for",
    kind: "agent",
    url: "",
    agent: "Antigravity",
    about: "Not tested with Cortex yet. Each box has one sign-in to it, which your own agy there uses too.",
    install: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
    command: "agy acp",
    sign_in: "agy login --no-browser",
    sign_out: "agy logout",
    ask_mode: "default",
    auto_mode: "auto",
  },
  { name: "Anthropic", group: "An API key", kind: "anthropic", url: "https://api.anthropic.com" },
  {
    name: "OpenAI",
    group: "An API key",
    kind: "openai",
    url: "https://api.openai.com/v1",
    ...withKey("openai"),
  },
  {
    name: "OpenRouter",
    group: "An API key",
    kind: "openai",
    url: "https://openrouter.ai/api/v1",
    ...withKey("openrouter"),
  },
  {
    name: "Ollama Cloud",
    group: "An API key",
    kind: "openai",
    url: "https://ollama.com/v1",
    ...withKey("ollama-cloud"),
  },
  {
    name: "Ollama",
    group: "Your own server",
    kind: "openai",
    url: "http://localhost:11434/v1",
    ...withKey(),
  },
  { name: "Another server", group: "Your own server", kind: "openai", url: "", ...withKey() },
  { name: "OpenCode", group: "Another agent", kind: "agent", url: "", ...openCode() },
  { name: "Another agent", group: "Another agent", kind: "agent", url: "" },
];

export const serviceOf = (account: { service: string }) =>
  services.find(({ name }) => name === account.service);

/** How to run the agent of an account: as the list says now, or for "Another agent" as the user said. */
export function commandsOf(account: { service: string } & AgentCommands): Partial<AgentCommands> {
  const service = serviceOf(account);
  return service?.command ? service : account;
}

/** Where an account keeps its sign-in and the agent's own files, in every box. */
export const accountFolder = (id: string) => `${home}/.cortex/accounts/${id}`;
