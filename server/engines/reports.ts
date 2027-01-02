// Takes what an agent says about itself out of the Agent Client Protocol.
import type { SessionUpdate } from "@agentclientprotocol/sdk/experimental/v2";
import type { Reports, SlashCommand } from "./engine.ts";

export function reportReader() {
  let usage: Partial<Reports["context"]> = {}; // each update only has what is new

  return (update: SessionUpdate): Partial<Reports> | undefined => {
    switch (update.sessionUpdate) {
      case "available_commands_update":
        return { commands: update.availableCommands as SlashCommand[] };
      case "usage_update": {
        const { used, size, cost } = update as Partial<Reports["context"]>;
        usage = { used: used ?? usage.used, size: size ?? usage.size, cost: cost ?? usage.cost };
        return usage.used && usage.size ? { context: usage as Reports["context"] } : undefined;
      }
    }
  };
}
