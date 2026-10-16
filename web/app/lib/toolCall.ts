// How a tool call is shown in the transcript: a one-line label and the text of its mono block.
/** The command a call stands for, as one line. */
export function summarizeArgs(name: string, args: unknown): string {
  const a = (args ?? {}) as Record<string, unknown>;
  if (name === "bash" && typeof a.command === "string") return a.command.split("\n")[0]!;
  const first = Object.values(a).find((v) => typeof v === "string") as string | undefined;
  return first?.split("\n")[0] ?? (Object.keys(a).length ? JSON.stringify(a) : "");
}

/** One line naming the tool and what it was asked to do; a shell command stands alone. */
export const callLabel = (name: string, args: unknown) => (name === "bash" ? summarizeArgs(name, args) || name : [name, summarizeArgs(name, args)].filter(Boolean).join(" "));

/** What goes in the mono block: the whole command for a shell call, the arguments for anything else. */
export function describeCall(name: string, args: unknown): string {
  const a = (args ?? {}) as Record<string, unknown>;
  if (name === "bash" && typeof a.command === "string") return a.command;
  return JSON.stringify(args ?? {}, null, 2);
}
