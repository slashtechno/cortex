// The tools of everything a user connected, named after the connection: "Work mail" gives work_mail_search.
import slugify from "slugify";
import type { Tool } from "../tools/tool.ts";
import { calendarTools } from "./calendar.ts";
import { mailTools } from "./mail/tools.ts";
import { type Connection, listConnections } from "./store.ts";

/** All tools of a connection, also those that are off. */
export function toolsOf(connection: Connection): Tool[] {
  if (connection.kind === "mail") return mailTools(connection.data);
  return calendarTools(connection.data);
}

export const prefixOf = (name: string) => slugify(name, { lower: true, strict: true, replacement: "_" });

export function connectionTools(userId: string): Tool[] {
  return listConnections(userId).flatMap((connection) =>
    toolsOf(connection)
      .filter(({ name }) => connection.rules[name] !== "off")
      .map((tool) => ({
        ...tool,
        name: `${prefixOf(connection.name)}_${tool.name}`,
        allowed: connection.rules[tool.name] ? connection.rules[tool.name] === "allow" : tool.allowed,
        // Of several mail accounts, the user has to see which one this is about.
        ...(tool.asks && {
          asks: async (...given: Parameters<typeof tool.asks>) => {
            const question = await tool.asks!(...given);
            return question && { ...question, title: `${connection.name}: ${question.title}` };
          },
        }),
        rule: { connection: connection.id, tool: tool.name },
      })),
  );
}
