// Shell secrets: vault entries a command may ask for by name. App-only secrets never pass through here.

export class SecretError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SecretError";
  }
}

export interface Secrets {
  // Values for exactly these names. Throws SecretError for a name that is unknown or not switched on for shell use.
  resolveShell(names: string[]): Promise<Record<string, string>>;
  // One line per use: which secret, which chat and tool.
  recordUse(use: { name: string; sessionId: string; tool: string; callId: string }): void;
}
