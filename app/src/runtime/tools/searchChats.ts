import { z } from "zod";
import { searchChats } from "../../db/chatSearch.ts";
import type { ToolSpec } from "../toolSpec.ts";

const schema = z.object({ query: z.string().min(1).describe("Words to find"), limit: z.number().int().positive().max(50).default(20).describe("Most results to return") });

export const searchChatsTool: ToolSpec<typeof schema> = {
  name: "search_chats",
  description:
    "Search every chat's history. Returns the matching chats as JSON. Use it before asking the user something they may have already told you in another chat.",
  schema,
  replay: "safe",
  run: async (a) => ({ text: JSON.stringify(searchChats(a.query, a.limit)) }),
};
