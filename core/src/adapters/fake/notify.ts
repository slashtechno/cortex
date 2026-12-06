// Notifier and skills stand-ins for tests: pushes are recorded, skills live in a map.
import type { SkillInfo } from "@cortex/shared";
import type { Notifier, PushMessage, PushTarget } from "../../ports/notifier.ts";
import type { SkillFiles } from "../../ports/skills.ts";

export function fakeNotifier(gone: Set<string> = new Set()): Notifier & { sent: { endpoint: string; message: PushMessage }[] } {
  const sent: { endpoint: string; message: PushMessage }[] = [];
  return {
    sent,
    async send(to: PushTarget, message: PushMessage) {
      sent.push({ endpoint: to.endpoint, message });
      return gone.has(to.endpoint) ? "gone" : "sent";
    },
    async generateKeys() {
      return { privateJWK: { kty: "EC" }, publicKey: "fake-public-key" };
    },
  };
}

export function fakeSkills(): SkillFiles & { files: Map<string, SkillInfo & { body: string }> } {
  const files = new Map<string, SkillInfo & { body: string }>();
  return {
    files,
    async list() {
      return [...files.values()].map(({ name, description }) => ({ name, description })).sort((a, b) => a.name.localeCompare(b.name));
    },
    async write(s) {
      files.set(s.name, s);
      return `skills/${s.name}/SKILL.md`;
    },
  };
}
