// Tells open pages what changed, so they never have to ask again and again.
import { EventEmitter } from "node:events";
import type { Item } from "./sessions/items.ts";

/** Either a row of a chat, sent whole, or the name of a list to load again. */
export type Change = { item: Item } | { list: string };

export const changes = new EventEmitter<{ change: [userId: string, change: Change] }>().setMaxListeners(0);

export const changed = (userId: string, list: string) => changes.emit("change", userId, { list });
