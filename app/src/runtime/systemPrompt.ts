// The one system prompt: small, stable prose shown verbatim in Settings. A line per chat names its folders.
import type { Box } from "../box/port.ts";
import { loadConfig } from "../config/load.ts";
import { browserModeFor } from "../browser/mode.ts";
import { listMcpServers } from "../mcp/registry.ts";
import { listProviders } from "../models/registry.ts";
import { getSession } from "../db/sessions.ts";
import { chatDir, memoryDir, sharedDirFor, skillsDir } from "../workspace/layout.ts";

// The box lists its own tools in /etc/box-tools (written by Dockerfile.box); an unreachable box just omits the line.
async function boxTools(box: Box): Promise<string[]> {
  try {
    return (await box.fs("/").readTextFile("/etc/box-tools")).split("\n").filter(Boolean);
  } catch {
    return [];
  }
}

export async function buildSystemPrompt(sessionId: string, box: Box): Promise<string> {
  const [cfg, servers, providers, tools] = await Promise.all([loadConfig(), listMcpServers(), listProviders(), boxTools(box)]);
  const session = getSession(sessionId);
  const parts: string[] = [];

  parts.push(
    "You are Cortex, a personal AI agent running on the user's own machine, not a stateless one-off chatbot. " +
      "Day to day you organize the user's inbox, edit their Notion, do research, and build small full-stack apps, in long unattended runs and quick asks alike."
  );

  const { name, timezone } = cfg.identity ?? {};
  if (name || timezone) {
    const facts = [name && `their name is ${name}`, timezone && `their timezone is ${timezone}`].filter(Boolean).join(" and ");
    parts.push(`You're talking with the person who owns this instance: ${facts}.`);
  }

  if (session) {
    const shared = sharedDirFor(sessionId);
    parts.push(
      `Your working folder is ${chatDir(sessionId)}; files for the user go there. ` +
        (shared ? `This chat is in a project; files shared by every chat of the project are in ${shared}.` : "This chat is not in a project.")
    );
  }

  parts.push(
    `Memory is markdown files in ${memoryDir()}: read what is relevant at the start of a task, and save durable facts about the user or their work there. ` +
      `Skills are folders in ${skillsDir()}, each with a SKILL.md: read the ones that match your task, and write a new one when you work out something repeatable.`
  );

  if (tools.length)
    parts.push(`Your shell is a Linux box with these installed: ${tools.join(", ")}. Use uv for Python (uv run, uvx) and bun for JavaScript and TypeScript.`);

  parts.push(
    "Some calls ask the user for approval first, such as shell commands in strict mode. When a call comes back saying it needs approval, stop and wait for their answer. " +
      "Do not retry it or work around it. In an unattended run a call that needs approval is denied; try another way, and if there is none, use report_blocked."
  );

  if (session && browserModeFor(sessionId) === "real") {
    parts.push("Your browser tool is currently driving the user's real, logged-in browser, not a disposable one.");
  }

  const services: string[] = [];
  const connected = servers.filter((s) => s.enabled).map((s) => s.id);
  if (connected.length) services.push(`connections: ${connected.join(", ")} (use connection_search, then connection_call)`);
  const names = providers.map((p) => p.label ?? p.id);
  if (names.length) services.push(`model providers: ${names.join(", ")}`);
  if (services.length) parts.push(`Currently connected: ${services.join("; ")}.`);

  return parts.join("\n\n");
}
