import { z } from "zod";
import type { Schema } from "ai";
import type { ToolTrust } from "@cortex/shared";

export interface ToolDef {
  name: string;
  description: string;
  // zod for built-in/skill tools; AI SDK jsonSchema() for MCP tools, whose servers declare raw JSON Schema.
  inputSchema: z.ZodTypeAny | Schema<unknown>;
  // See permissions/tiers.ts. Vault-secret access is gated at skill approval, not by this field.
  trust: ToolTrust;
  // Resolves trust per call; browser tools are "egress" only while the session's real browser is active.
  dynamicTrust?: (sessionId: string) => Promise<ToolTrust>;
  // Always pauses for a human (CAPTCHA, 2FA), regardless of trust or classifier result.
  alwaysRequiresHuman?: boolean;
  execute: (args: unknown) => Promise<unknown>;
}

export type PermissionCheck = (
  sessionId: string,
  toolCall: {
    toolName: string;
    description: string;
    trust: ToolTrust;
    dynamicTrust?: (sessionId: string) => Promise<ToolTrust>;
    alwaysRequiresHuman?: boolean;
    args: unknown;
  }
) => Promise<{ allowed: boolean; reason?: string }>;

const FALLBACK_SCHEMA_CHARS = 150;
const schemaCharsCache = new WeakMap<object, number>();

// Size of the JSON Schema the model is sent for this tool, in characters. Flat fallback for a
// schema that cannot be read synchronously.
export function toolSchemaChars(schema: ToolDef["inputSchema"]): number {
  const cached = schemaCharsCache.get(schema);
  if (cached !== undefined) return cached;
  let chars = FALLBACK_SCHEMA_CHARS;
  try {
    const json = "jsonSchema" in schema ? schema.jsonSchema : z.toJSONSchema(schema as z.ZodTypeAny);
    if (typeof (json as { then?: unknown }).then !== "function") chars = JSON.stringify(json).length;
  } catch {
    // Keep the fallback.
  }
  schemaCharsCache.set(schema, chars);
  return chars;
}
