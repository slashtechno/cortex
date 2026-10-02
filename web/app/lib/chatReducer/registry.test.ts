import { describe, expect, test } from "bun:test";
import { EventPayload } from "@cortex/shared";
import { EVENT_HANDLERS } from "./index.ts";

// The `satisfies EventHandlers` in index.ts only holds when the build typechecks; this walks
// the zod schema at runtime so a drift between shared/src/events.ts and the registry still fails.
describe("chat event-renderer registry", () => {
  test("every EventPayload variant has a registered handler", () => {
    const declaredTypes = EventPayload.options.map((option) => option.shape.type.value);
    for (const type of declaredTypes) {
      // Not expect().toHaveProperty() — it splits on "." and every dotted event name
      // ("user.message") would need a nested object instead of a flat key.
      expect(Object.prototype.hasOwnProperty.call(EVENT_HANDLERS, type)).toBe(true);
      expect(typeof EVENT_HANDLERS[type as keyof typeof EVENT_HANDLERS]).toBe("function");
    }
  });

  test("the registry declares no handler for a type EventPayload doesn't have", () => {
    const declaredTypes = new Set<string>(EventPayload.options.map((option) => option.shape.type.value));
    for (const registeredType of Object.keys(EVENT_HANDLERS)) {
      expect(declaredTypes.has(registeredType)).toBe(true);
    }
  });
});
