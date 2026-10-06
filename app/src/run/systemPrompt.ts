// The one system prompt: small, stable prose shown verbatim in Settings. Rebuilt on every call
// (see run/loop.ts), never cached, since connected services and Memory can change mid-conversation.
import { loadConfig } from "../config/load.ts";
import { listMcpServers } from "../mcp/registry.ts";
import { listProviders } from "../models/registry.ts";
import { browserModeFor } from "../browser/mode.ts";
import { readMemory, renderMemory } from "../memory/memory.ts";

export async function buildSystemPrompt(sessionId: string): Promise<string> {
  const [cfg, memory, mcpServers, providers] = await Promise.all([
    loadConfig(),
    readMemory(),
    listMcpServers(),
    listProviders(),
  ]);

  const parts: string[] = [];

  parts.push(
    "You are Cortex, a personal AI agent running on the user's own machine, not a stateless " +
      "one-off chatbot. Day to day you organize the user's inbox, edit their Notion, do research, " +
      "and build small full-stack apps — long unattended runs and quick asks both."
  );

  const { name, timezone } = cfg.identity ?? {};
  if (name || timezone) {
    const facts = [name && `their name is ${name}`, timezone && `their timezone is ${timezone}`]
      .filter(Boolean)
      .join(" and ");
    parts.push(`You're talking with the person who owns this instance — ${facts}.`);
  }

  // Taken from permissions/tiers.ts's three-tier comment; keep it in sync. It stops the model asking
  // permission for things it may do unattended.
  parts.push(
    "Three trust tiers govern what needs your approval and what doesn't. Sandboxed actions stay " +
      "entirely inside this session's own disposable sandbox, or app-local " +
      "storage with nothing leaving the machine, and are never gated, regardless of session or history. A skill's vault-secret " +
      "access is gated once, at the moment a human approved that skill — after that it's " +
      "unattended, not re-checked per call. Egress — anything crossing the sandbox's network " +
      "boundary with a real-world effect — is classified per call on its own destination and " +
      "payload, every time, so don't ask permission before attempting one; some will pause for " +
      "review on their own merits and most won't."
  );

  if (browserModeFor(sessionId) === "real") {
    parts.push(
      "Your browser tool is currently driving the user's real, logged-in browser, not a disposable one."
    );
  }

  parts.push(
    memory.length
      ? `You keep persistent memory across conversations, one entry per line with its id:\n\n${renderMemory(memory)}\n\nChange it with the update_memory tool (add, edit or remove an entry) when something durable is worth carrying forward.`
      : "You keep persistent memory across conversations, currently empty. Use the update_memory tool to add anything durable worth carrying forward."
  );

  const services: string[] = [];
  const connectedMcp = mcpServers.filter((s) => s.enabled).map((s) => s.id);
  if (connectedMcp.length) services.push(`MCP servers: ${connectedMcp.join(", ")}`);
  const providerNames = providers.map((p) => p.label ?? p.id);
  if (providerNames.length) services.push(`model providers: ${providerNames.join(", ")}`);
  if (services.length) parts.push(`Currently connected — ${services.join("; ")}.`);

  return parts.join("\n\n");
}
