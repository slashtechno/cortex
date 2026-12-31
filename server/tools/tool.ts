import type { z } from "zod";
import type { Session } from "../sessions/store.ts";

type Question = { title: string; detail: string } | undefined;

/** Something Cortex can do for an agent. The description and the fields are all an agent knows about it. */
export type Tool = {
  name: string;
  description: string;
  input: z.ZodObject;
  /** What the user reads before allowing it. Left out for a tool that only reads, and nothing if there is no need. */
  asks?: (input: never, session: Session) => Question | Promise<Question>;
  /** Used without asking in Auto. The user can change this for the tools of a connection. */
  allowed?: boolean;
  /** Where that choice of the user's is kept. */
  rule?: { connection: string; tool: string };
  run: (input: never, session: Session) => Promise<string> | string;
};

/** Checks that asks and run take what input describes. */
export const tool = <Input extends z.ZodObject>(definition: {
  name: string;
  description: string;
  input: Input;
  asks?: (input: z.infer<Input>, session: Session) => Question | Promise<Question>;
  allowed?: boolean;
  run: (input: z.infer<Input>, session: Session) => Promise<string> | string;
}) => definition as unknown as Tool;
