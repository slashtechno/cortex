// Agents suggest memories, and the user decides, also in Auto: what is saved here steers every later session, so
// a web page or mail must not be able to put something in.
import { z } from "zod";
import { listSkills } from "../skills/skills.ts";
import type { Tool } from "../tools/tool.ts";
import { tool } from "../tools/tool.ts";
import { deleteMemory, getMemory, listMemories, saveMemory } from "./store.ts";

/** The user's own skills, and those that come with Cortex and are on. */
const skillsOf = (userId: string) => [
  ...listMemories(userId)
    .filter(({ always }) => !always)
    .map(({ id, title, text }) => ({ id, about: title, text })),
  ...listSkills(userId)
    .filter(({ on }) => on)
    .map(({ name, about, text }) => ({ id: name, about, text })),
];

/** What comes with Cortex cannot be changed or deleted, so an agent that tries is told what can be done. */
function ownMemory(userId: string, id: string) {
  if (listSkills(userId).some(({ name }) => name === id))
    throw new Error(
      `${id} comes with Cortex. The user can turn it off in Settings, and you can suggest a skill of theirs.`,
    );
  return getMemory(userId, id);
}

/** What every session is told: memories whole, and of skills only what they are for. */
export function describeMemories(userId: string): string {
  const memories = listMemories(userId).filter(({ always }) => always);
  const skills = skillsOf(userId);
  return [
    memories.length > 0 && "What the user wants every session to know:",
    ...memories.map(({ id, title, text }) => `\n## ${title} (memory ${id})\n${text}`),
    skills.length > 0 && "\nSkills for every box. Read one with read_skill before work it is about:",
    ...skills.map(({ id, about }) => `- ${id}: ${about}`),
  ]
    .filter(Boolean)
    .join("\n");
}

export const memoryTools: Tool[] = [
  tool({
    name: "read_skill",
    description: "Reads how the user wants something done. Without an id, lists what there is.",
    input: z.object({ id: z.string().optional() }),
    run({ id }, { user_id }) {
      const skills = skillsOf(user_id);
      if (!id) return skills.map(({ id, about }) => `${id}: ${about}`).join("\n") || "There are none.";
      const skill = skills.find((skill) => skill.id === id);
      if (!skill) throw new Error(`There is no skill ${id}`);
      return skill.text;
    },
  }),
  tool({
    name: "save_memory",
    description:
      "Suggests a memory or a skill of the user's for all sessions, in all boxes, or a change to one. Use it when the user asks, or corrects something that will come up again. What is only about one project belongs in the AGENTS.md of its folder.",
    input: z.object({
      id: z.string().optional().describe("Only to change an existing one."),
      title: z.string().min(1).max(120).describe("Says when it matters, such as: How to write my invoices."),
      text: z.string().min(1).describe("Markdown."),
      kind: z
        .enum(["memory", "skill"])
        .describe(
          "A memory goes to every session whole, so only a line or two. A skill says how to do something, and is read when needed.",
        ),
    }),
    asks({ id, title, text, kind }, { user_id }) {
      if (id) ownMemory(user_id, id); // a mistake goes back to the agent, not to the user
      return {
        title: `${id ? "Change" : "Create"} a ${kind}: ${title}`,
        detail: `${text}\n\n${kind === "memory" ? "In every session." : "Read when needed."}`,
      };
    },
    run: ({ id, title, text, kind }, { user_id }) =>
      `Saved as ${saveMemory(user_id, { title, text, always: kind === "memory" }, id)}.`,
  }),
  tool({
    name: "delete_memory",
    description: "Deletes a memory or a skill of the user's.",
    input: z.object({ id: z.string() }),
    asks({ id }, { user_id }) {
      const { title, text, always } = ownMemory(user_id, id);
      return { title: `Delete a ${always ? "memory" : "skill"}: ${title}`, detail: text };
    },
    run({ id }, { user_id }) {
      deleteMemory(user_id, id);
      return "Deleted.";
    },
  }),
];
