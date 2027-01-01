// Where models can come from. The kind decides which agent runs them.

import { home } from "../boxes/shell.ts";
export const kinds = {
  // signIn is the agent's own command for it, in the box. Without one, the account has a key.
  claude: { engine: "claude", signIn: "auth login" },
  chatgpt: { engine: "fx", signIn: "login codex" },
  opencode: { engine: "opencode", signIn: "auth login --standalone opencode" },
  anthropic: { engine: "claude", signIn: null },
  openai: { engine: "fx", signIn: null },
} as const;

export type Kind = keyof typeof kinds;

/** What the user can add. All but the last fill in the kind and address by themselves. */
export const services: { name: string; group: string; kind: Kind; url: string }[] = [
  { name: "Claude", group: "A plan you pay for", kind: "claude", url: "" },
  { name: "ChatGPT", group: "A plan you pay for", kind: "chatgpt", url: "" },
  { name: "OpenCode", group: "Free, or a plan you pay for", kind: "opencode", url: "" },
  { name: "Anthropic", group: "An API key", kind: "anthropic", url: "https://api.anthropic.com" },
  { name: "OpenAI", group: "An API key", kind: "openai", url: "https://api.openai.com/v1" },
  { name: "OpenRouter", group: "An API key", kind: "openai", url: "https://openrouter.ai/api/v1" },
  { name: "Ollama Cloud", group: "An API key", kind: "openai", url: "https://ollama.com/v1" },
  { name: "Ollama", group: "Your own server", kind: "openai", url: "http://localhost:11434/v1" },
  { name: "Another server", group: "Your own server", kind: "openai", url: "" },
];

/** Where an account keeps its sign-in and the agent's own files, in every box. */
export const accountFolder = (id: string) => `${home}/.cortex/accounts/${id}`;
