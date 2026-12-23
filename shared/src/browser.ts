// The live browser view's messages over /api/tasks/:id/browser. Frames, tabs and input are agent-browser's own stream messages, relayed as they are.

/** Characters of a key's `key` and `code` names: well above the longest DOM key name. */
export const MAX_KEY_NAME = 40;

export type LivePage = { url: string; title: string };
export type LiveTab = { tabId: string; title: string; url: string; active: boolean };
export type FrameMeta = { deviceWidth: number; deviceHeight: number; timestamp: number };

/** Who holds the browser: this viewer, another viewer, or nobody (the agent may act). */
export type LiveControl = "you" | "other" | null;

export type LiveServerMessage =
  | { type: "frame"; seq: number; data: string; metadata: FrameMeta }
  | { type: "tabs"; tabs: LiveTab[] }
  /** `open`: a browser is open for the task; `last`: the page it was last on, after it closed; `watching`: the name of the user's own browser, which can only be watched here. */
  | { type: "state"; open: boolean; last: LivePage | null; control: LiveControl; watching?: string }
  | { type: "error"; message: string };

export type LiveStep =
  | { kind: "open"; url: string }
  | { kind: "back" | "forward" | "reload" }
  | { kind: "tab"; id: string }
  | { kind: "text"; text: string }
  | { kind: "viewport"; width: number; height: number; scale: number };

export type LiveClientMessage =
  | { type: "input_mouse" | "input_keyboard"; [k: string]: unknown }
  | { type: "ack"; seq: number }
  /** Taking control sizes the page to the viewer; letting go puts it back. */
  | { type: "control"; take: true; width: number; height: number; scale: number }
  | { type: "control"; take: false }
  | { type: "step"; step: LiveStep }
  /** Looks again for a browser, after the task's own steps may have opened one. */
  | { type: "check" };
