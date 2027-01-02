import type { ChatEvent } from "../engines/engine.ts";
import type { Item } from "./items.ts";
import { addItem, saveItem } from "./store.ts";

/** Writes an agent's text and steps to the chat. Text arrives in many small pieces, so it is saved a few times a second. */
export function chatWriter(sessionId: string) {
  const rows = new Map<string, Item>();
  const unsaved = new Set<Item>();
  const save = () => {
    for (const item of unsaved) saveItem(item);
    unsaved.clear();
  };
  const timer = setInterval(save, 100);
  return {
    save,
    write(event: ChatEvent) {
      if (event.type === "note") {
        save(); // what came before it, so that nobody sees them in another order
        addItem(sessionId, { type: "note", data: { text: event.text, error: event.error } });
        return;
      }
      const { type } = event;
      const key = type === "step" ? event.step.key : event.key;
      const data = type === "step" ? { ...event.step } : { text: event.text, point: event.point };
      const row = rows.get(key);
      if (row) {
        row.data = data;
        unsaved.add(row);
      } else {
        save();
        rows.set(key, addItem(sessionId, { type, data } as Item));
      }
    },
    finish() {
      clearInterval(timer);
      for (const row of rows.values()) {
        if (row.type !== "step" || row.data.status !== "running") continue;
        row.data.status = "failed";
        unsaved.add(row);
      }
      save();
    },
  };
}
