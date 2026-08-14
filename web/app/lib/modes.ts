export const MODES = [
  { id: "basic", label: "basic", hint: "safe tools only" },
  { id: "ask", label: "ask", hint: "per-capability approval" },
  { id: "dangerous", label: "dangerous", hint: "full trust, no per-call friction" },
] as const;
