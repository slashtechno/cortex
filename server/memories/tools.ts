// Agents suggest memories, and the user decides, also in Auto: what is saved here steers every later session, so
// a web page or mail must not be able to put something in.
import { z } from "zod";
import type { Tool } from "../tools/tool.ts";
import { tool } from "../tools/tool.ts";
import { deleteMemory, getMemory, listMemories, saveMemory } from "./store.ts";

/** What every session is told: some memories whole, and of the others only that they are there. */
export function describeMemories(userId: string): string {
  const [always = [], others = []] = [1, 0].map((when) =>
    listMemories(userId).filter(({ always }) => always === when),
  );
  return [
    always.length > 0 && "What the user wants every session to know:",
    ...always.map(({ id, title, text }) => `\n## ${title} (memory ${id})\n${text}`),
    others.length > 0 && "\nRead these with read_memory before work they are about:",
    ...others.map(({ id, title }) => `- ${id}: ${title}`),
  ]
    .filter(Boolean)
    .join("\n");
}

export const memoryTools: Tool[] = [
  tool({
    name: "read_memory",
    description: "Reads something the user keeps for all sessions, in all boxes. Without an id, lists them.",
    input: z.object({ id: z.string().optional() }),
    run({ id }, { user_id }) {
      if (id) return getMemory(user_id, id).text;
      return (
        listMemories(user_id)
          .map(({ id, title }) => `${id}: ${title}`)
          .join("\n") || "There are none."
      );
    },
  }),
  tool({
    name: "save_memory",
    description:
      "Suggests something to keep for all sessions, in all boxes, or a change to it. Use it when the user asks, or corrects something that will come up again. What is only about one project belongs in the AGENTS.md of its folder.",
    input: z.object({
      id: z.string().optional().describe("Only to change an existing memory."),
      title: z.string().min(1).max(120).describe("Says when it matters, such as: How to write my invoices."),
      text: z.string().min(1).describe("Markdown."),
      always: z
        .boolean()
        .describe(
          "true gives it to every session: only for a line or two. false for how-tos, which are read when needed.",
        ),
    }),
    asks({ id, title, text, always }, { user_id }) {
      if (id) getMemory(user_id, id); // a mistake goes back to the agent, not to the user
      return {
        title: `${id ? "Change" : "Create"} a memory: ${title}`,
        detail: `${text}\n\n${always ? "In every session." : "Read when needed."}`,
      };
    },
    run: ({ id, ...memory }, { user_id }) => `Saved as ${saveMemory(user_id, memory, id)}.`,
  }),
  tool({
    name: "delete_memory",
    description: "Deletes a memory.",
    input: z.object({ id: z.string() }),
    asks({ id }, { user_id }) {
      const { title, text } = getMemory(user_id, id);
      return { title: `Delete a memory: ${title}`, detail: text };
    },
    run({ id }, { user_id }) {
      deleteMemory(user_id, id);
      return "Deleted.";
    },
  }),
];
