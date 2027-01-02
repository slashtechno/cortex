import type { Item, Question, Step } from "./items.ts";

/**
 * A chat as Markdown: for the user to keep or send, and for an agent that has to continue it. That one goes without
 * the output of steps, which can be more than its model can read.
 */
export function transcript(items: Item[], steps: "full" | "short" | "none" = "full"): string {
  return items
    .map((item) => {
      switch (item.type) {
        case "user":
          return `**${item.data.from ?? "User"}:**\n\n${item.data.text}`;
        case "text":
          return item.data.text;
        case "step":
          return steps === "none" ? "" : step(item.data, steps === "full");
        case "question":
          return question(item.data);
        default:
          return "";
      }
    })
    .filter(Boolean)
    .join("\n\n");
}

function question({ text, fields, given = [] }: Question) {
  const answers = given.map(({ label, text }) => `- ${label}: ${text}`);
  return [text, ...(answers.length > 0 ? answers : fields.map(({ label }) => `- ${label}: no answer`))].join(
    "\n",
  );
}

function step({ kind, title, status, output }: Step, withOutput: boolean) {
  const heading = `*${kind}: ${title.split("\n")[0]}${status === "failed" ? " (failed)" : ""}*`;
  if (!output || !withOutput) return heading;
  const fence = "`".repeat(Math.max(3, ...(output.match(/`+/g) ?? []).map((run) => run.length + 1)));
  return `${heading}\n\n${fence}\n${output}\n${fence}`;
}
