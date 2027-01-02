// An agent goes on while an approval waits for the user, so what it asked for can get out of date.
import { z } from "zod";
import { listItems, saveAnswer } from "../sessions/store.ts";
import { tool } from "./tool.ts";

export const withdrawRequest = tool({
  name: "withdraw_request",
  description:
    "Takes back what you asked the user to allow, while it still waits and when what you asked for is out of date. To change it, withdraw it and ask again.",
  input: z.object({ request: z.number().describe("The number you got when the user was asked.") }),
  run({ request }, session) {
    const item = listItems(session.id).find(({ id }) => id === request);
    if (item?.type !== "approval" || !(item.data.action || item.data.site))
      throw new Error(`There is no request ${request} in this session`);
    const { answer } = item.data;
    if (answer !== "waiting") throw new Error(`Too late: it was already ${answer}`);
    saveAnswer(item, "withdrawn");
    return "Withdrawn. The user is no longer asked.";
  },
});
