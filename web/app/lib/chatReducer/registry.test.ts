import { describe, expect, test } from "bun:test";
import { EventPayload } from "@cortex/shared";
import { EVENT_HANDLERS } from "./index.ts";

// Belt-and-suspenders on top of the `satisfies Record<EventType, EventHandler>` in index.ts:
// that check only holds as long as the build actually typechecks. This walks the zod schema
// directly at runtime, so a drift between shared/src/events.ts and this registry fails a test
// even under a build that skips typechecking — see TEMP_REFACTOR_DUMP.md section 8's "every
// event type has a renderer, enforced by a test."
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
