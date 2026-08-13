import { cn } from "../lib/cn.ts";

export interface Bubble {
  role: "user" | "assistant";
  text: string;
  streaming?: boolean;
}

export function MessageBubble({ role, text, streaming }: Bubble) {
  return (
    <div
      className={cn(
        "max-w-[80%] rounded-lg px-3 py-2 text-sm",
        role === "user" ? "self-end bg-accent text-accent-foreground" : "self-start bg-muted text-foreground",
        streaming && "opacity-70"
      )}
    >
      {text}
    </div>
  );
}
