import { z } from "zod";
import type { Approval } from "../sessions/items.ts";
import type { Session } from "../sessions/store.ts";

type Asked = Pick<Approval, "title" | "detail"> | undefined;

/** Something Cortex can do for an agent. The description and the fields are all an agent knows about it. */
export type Tool = {
  name: string;
  description: string;
  /** The fields, as JSON Schema. */
  schema: object;
  /** Checks what an agent sent, and fails with words it can act on. */
  parse: (input: unknown) => unknown;
  /** What the user reads before allowing it. Left out for a tool that only reads, and nothing if there is no need. */
  asks?: (input: never, session: Session) => Asked | Promise<Asked>;
  /** Used without asking in Auto. The user can change this for the tools of a connection. */
  allowed?: boolean;
  /** When it does not ask in Auto although it is set to Ask. Shown beside that choice. */
  exception?: string;
  /** Where that choice of the user's is kept. */
  rule?: { connection: string; tool: string };
  run: (input: never, session: Session) => Promise<string> | string;
};

/** A tool of Cortex's own. Its fields are written with zod, so that asks and run know what they get. */
export const tool = <Input extends z.ZodObject>({
  input,
  ...definition
}: {
  name: string;
  description: string;
  input: Input;
  asks?: (input: z.infer<Input>, session: Session) => Asked | Promise<Asked>;
  allowed?: boolean;
  exception?: string;
  run: (input: z.infer<Input>, session: Session) => Promise<string> | string;
}) =>
  ({
    ...definition,
    schema: z.toJSONSchema(input, { io: "input" }),
    parse(given) {
      const { data, error } = input.safeParse(given);
      if (error) throw new Error(z.prettifyError(error));
      return data;
    },
  }) as Tool;
