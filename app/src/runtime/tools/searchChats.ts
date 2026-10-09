import { z } from "zod";
import { searchChats } from "../../db/chatSearch.ts";
import type { ToolSpec } from "../toolSpec.ts";

const schema = z.object({ query: z.string().min(1), limit: z.number().int().positive().max(50).default(20) });

export const searchChatsTool: ToolSpec<typeof schema> = {
  name: "search_chats",
  description:
    "Full-text search across every chat's history (stemmed and ranked). Use it before asking the user something they may have already told you in another chat.",
  schema,
  replay: "safe",
  run: async (a) => ({ text: JSON.stringify(searchChats(a.query, a.limit)) }),
};
