import type { z } from "zod";
import type { Session } from "../sessions/store.ts";

/** Something Cortex can do for an agent. The description and the fields are all an agent knows about it. */
export type Tool = {
  name: string;
  description: string;
  input: z.ZodObject;
  /** What the user reads before allowing it. Left out for a tool that only reads. */
  asks?: (input: never, session: Session) => { title: string; detail: string };
  run: (input: never, session: Session) => Promise<string> | string;
};

/** Checks that asks and run take what input describes. */
export const tool = <Input extends z.ZodObject>(definition: {
  name: string;
  description: string;
  input: Input;
  asks?: (input: z.infer<Input>, session: Session) => { title: string; detail: string };
  run: (input: z.infer<Input>, session: Session) => Promise<string> | string;
}) => definition as unknown as Tool;
