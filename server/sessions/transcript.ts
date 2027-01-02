import type { Item, Question, Step } from "./items.ts";

/**
 * A chat as Markdown: for the user to keep or send, and for an agent that has to continue it. That one goes without
 * the output of steps, which can be more than its model can read.
 */
export function transcript(items: Item[], steps: "full" | "short" | "none" = "full"): string {
  let speaker = "";
  return items
    .flatMap((item) => {
      const text = asText(item, steps);
      if (!text) return [];
      const before = speaker;
      speaker = item.type === "user" ? (item.data.from ?? "User") : "Agent";
      return item.type === "user" || speaker !== before ? [`**${speaker}:**`, text] : [text];
    })
    .join("\n\n");
}

function asText(item: Item, steps: "full" | "short" | "none") {
  switch (item.type) {
    case "user":
    case "text":
      return item.data.text;
    case "step":
      return steps === "none" ? "" : step(item.data, steps === "full");
    case "approval":
      return `*Asked the user to allow: ${item.data.title.split("\n")[0]} (${item.data.answer})*`;
    case "question":
      return question(item.data);
  }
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
