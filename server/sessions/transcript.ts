import type { Item } from "./items.ts";

/** A chat as Markdown: for the user to keep or send, and for an agent that has to continue it. */
export function transcript(items: Item[], options = { steps: true }): string {
  return items
    .map((item) => {
      switch (item.type) {
        case "user":
          return `**${item.data.from ?? "User"}:**\n\n${item.data.text}`;
        case "text":
          return item.data.text;
        case "step":
          return options.steps ? step(item.data) : "";
        default:
          return "";
      }
    })
    .filter(Boolean)
    .join("\n\n");
}

function step({ kind, title, status, output }: Extract<Item, { type: "step" }>["data"]) {
  const heading = `*${kind}: ${title.split("\n")[0]}${status === "failed" ? " (failed)" : ""}*`;
  if (!output) return heading;
  const fence = "`".repeat(Math.max(3, ...(output.match(/`+/g) ?? []).map((run) => run.length + 1)));
  return `${heading}\n\n${fence}\n${output}\n${fence}`;
}
