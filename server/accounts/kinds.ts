// Where models can come from. The kind decides which agent runs them.

export const kinds = {
  claude: { label: "Claude plan", engine: "claude", signIn: "claude auth login" },
  chatgpt: { label: "ChatGPT plan", engine: "fx", signIn: "fx login codex" },
  anthropic: { label: "Anthropic API key", engine: "claude", signIn: null },
  openai: { label: "API key or address", engine: "fx", signIn: null },
} as const;

export type Kind = keyof typeof kinds;

/** Ready-made addresses for the "openai" kind, which is most of the world. */
export const services = [
  { name: "OpenAI", url: "https://api.openai.com/v1" },
  { name: "OpenRouter", url: "https://openrouter.ai/api/v1" },
  { name: "Ollama Cloud", url: "https://ollama.com/v1" },
  { name: "Ollama on this computer", url: "http://localhost:11434/v1" },
];

/** Where an account keeps its sign-in and the agent's own files, in every box. */
export const accountFolder = (id: string) => `/home/dev/.cortex/accounts/${id}`;
