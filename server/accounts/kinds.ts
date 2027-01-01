// Where models can come from. The kind decides which agent runs them.

import { home } from "../boxes/shell.ts";

const oncePerBox = "Sign in once in each box, when a session there first uses it.";

export const kinds = {
  // inBox means that the agent is signed in to in each box. Otherwise the account has a key or an address.
  claude: { engine: "claude", inBox: true, about: `Runs in Claude Code. ${oncePerBox}` },
  chatgpt: { engine: "fx", inBox: true, about: `Runs in fx. ${oncePerBox}` },
  anthropic: { engine: "claude", inBox: false, about: "Runs in Claude Code." },
  openai: { engine: "fx", inBox: false, about: "Runs in fx." },
  agent: {
    engine: "agent",
    inBox: true,
    about: "It works with its own settings in each box, and decides when to ask about commands and files.",
  },
} as const;

export type Kind = keyof typeof kinds;

type Service = { name: string; group: string; kind: Kind; url: string } & Partial<AgentCommands>;

/** What installs an agent in a box, starts it there with the Agent Client Protocol, and signs in to it. */
export type AgentCommands = { install: string; command: string; sign_in: string };

/** What the user can add. Each fills in what is known about it. A new agent needs no code, only an entry here. */
export const services: Service[] = [
  { name: "Claude", group: "A plan you pay for", kind: "claude", url: "" },
  { name: "ChatGPT", group: "A plan you pay for", kind: "chatgpt", url: "" },
  { name: "Anthropic", group: "An API key", kind: "anthropic", url: "https://api.anthropic.com" },
  { name: "OpenAI", group: "An API key", kind: "openai", url: "https://api.openai.com/v1" },
  { name: "OpenRouter", group: "An API key", kind: "openai", url: "https://openrouter.ai/api/v1" },
  { name: "Ollama Cloud", group: "An API key", kind: "openai", url: "https://ollama.com/v1" },
  { name: "Ollama", group: "Your own server", kind: "openai", url: "http://localhost:11434/v1" },
  { name: "Another server", group: "Your own server", kind: "openai", url: "" },
  {
    name: "OpenCode",
    group: "Another agent",
    kind: "agent",
    url: "",
    install: "mise use -g opencode",
    command: "opencode acp",
    sign_in: "opencode auth login",
  },
  { name: "Another agent", group: "Another agent", kind: "agent", url: "" },
];

/** Where an account keeps its sign-in and the agent's own files, in every box. */
export const accountFolder = (id: string) => `${home}/.cortex/accounts/${id}`;
