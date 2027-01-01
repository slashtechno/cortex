// The tools of everything a user connected, named after the connection: "Work mail" gives work_mail_search.
import { hash } from "node:crypto";
import slugify from "slugify";
import { choicesOf } from "../boxes/store.ts";
import type { Tool } from "../tools/tool.ts";
import { browserTools } from "./browser.ts";
import { calendarTools } from "./calendar.ts";
import { mailTools } from "./mail/tools.ts";
import { mcpTools } from "./mcp.ts";
import { type Connection, listConnections } from "./store.ts";

/** All tools of a connection, also those that are off. */
export function toolsOf(connection: Connection): Tool[] {
  if (connection.kind === "mail") return mailTools(connection.data);
  if (connection.kind === "calendar") return calendarTools(connection.data);
  if (connection.kind === "browser") return browserTools(connection);
  return mcpTools(connection);
}

export const prefixOf = (name: string) => slugify(name, { lower: true, strict: true, replacement: "_" });

/**
 * "notion" and "search" give notion_search, and notion-search stays. Claude takes up to 64 letters, and an agent puts
 * its own word before these, so a long name ends in a few letters made from all of it, which keeps two apart.
 */
function fullName(prefix: string, name: string) {
  const named = name.startsWith(`${prefix}_`) || name.startsWith(`${prefix}-`);
  const full = (named ? name : `${prefix}_${name}`).replace(/[^\w-]/g, "_");
  return full.length <= 48 ? full : `${full.slice(0, 43)}_${hash("sha256", full).slice(0, 4)}`;
}

export function connectionTools(userId: string, box: string): Tool[] {
  const { without } = choicesOf(userId, box);
  const connections = listConnections(userId).filter(({ id }) => !without.includes(id));
  return connections.flatMap((connection) =>
    toolsOf(connection)
      .filter(({ name }) => connection.rules[name] !== "off")
      .map((tool) => ({
        ...tool,
        name: fullName(prefixOf(connection.name), tool.name),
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
