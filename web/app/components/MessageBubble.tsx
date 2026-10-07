import type { Bubble } from "../lib/chatReducer/bubbles.ts";
import { ArtifactCard } from "./ArtifactCard.tsx";
import { AssistantBubble } from "./bubbles/AssistantBubble.tsx";
import { DividerBubble } from "./bubbles/DividerBubble.tsx";
import { EgressBubble } from "./bubbles/EgressBubble.tsx";
import { ErrorBubble } from "./bubbles/ErrorBubble.tsx";
import { ReasoningBubble } from "./bubbles/ReasoningBubble.tsx";
import { ToolCallBubble } from "./bubbles/ToolCallBubble.tsx";
import { UserBubble } from "./bubbles/UserBubble.tsx";

export function MessageBubble(b: Bubble & { sessionId: string }) {
  switch (b.role) {
    case "tool":
      return <ToolCallBubble {...b} />;
    case "artifact":
      return <ArtifactCard {...b} />;
    case "reasoning":
      return <ReasoningBubble {...b} />;
    case "divider":
      return <DividerBubble {...b} />;
    case "egress":
      return <EgressBubble {...b} />;
    case "error":
      return <ErrorBubble {...b} />;
    case "user":
      return <UserBubble {...b} />;
    case "assistant":
      return <AssistantBubble {...b} />;
  }
}
