import { FileText, Globe, Image, Shapes, Workflow, type LucideIcon } from "lucide-react";
import type { ChatItem } from "@cortex/shared";

export type Artifact = Extract<ChatItem, { kind: "artifact" }>;

/** What `ArtifactBody` draws: a chat's artifact, or a file mapped onto the same kinds. */
export type ArtifactContent = Pick<Artifact, "artifact" | "content" | "title">;

const KINDS: Record<Artifact["artifact"], { label: string; icon: LucideIcon }> = {
  mermaid: { label: "Diagram", icon: Workflow },
  html: { label: "HTML preview", icon: Globe },
  svg: { label: "SVG", icon: Shapes },
  markdown: { label: "Markdown", icon: FileText },
  image: { label: "Image", icon: Image },
};

export const artifactKind = (a: Artifact) => KINDS[a.artifact];
export const artifactTitle = (a: Artifact) => a.title ?? KINDS[a.artifact].label;

export const artifactsIn = (items: ChatItem[]) => items.filter((i): i is Artifact => i.kind === "artifact");

/** Where the newest turn starts: the last message that began a run, whoever sent it. A system note does not start one. */
export const lastTurnStart = (items: ChatItem[]) => items.findLastIndex((i) => i.kind === "user" && i.source !== "system");

/** Open by default only in the newest turn, so a reload and navigating back look the same and older turns stay compact. */
export const openByDefault = (index: number, turnStart: number) => index > turnStart;
