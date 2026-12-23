// Shows the user where Cortex works: asks the script in that tab (marksPage.ts) to draw. Only a display: the page can hide or copy it.
import { MARKS_PORT, type Mark } from "./state.ts";

// A page busy with a dialog or a script answers late; the step goes on without it.
const ANSWER_MS = 500;

export function createMarks() {
  // What is drawn lasts as long as its port, so it also goes when this worker does.
  const ports = new Map<number, chrome.runtime.Port>();
  const hide = (tab: number) => {
    ports.get(tab)?.disconnect();
    ports.delete(tab);
  };
  return {
    hide,
    /** Draws in the page now in the tab, unless `still` says the work there has ended meanwhile. */
    async show(tab: number, still: () => boolean) {
      try {
        await chrome.scripting.executeScript({ target: { tabId: tab }, files: ["marksPage.js"], injectImmediately: true });
        if (!still()) return;
        hide(tab);
        const port = chrome.tabs.connect(tab, { name: MARKS_PORT, frameId: 0 });
        ports.set(tab, port);
        port.onDisconnect.addListener(() => {
          // Chrome reports a page that went away here, and logs it unless it is read.
          void chrome.runtime.lastError;
          if (ports.get(tab) === port) ports.delete(tab);
        });
      } catch {
        // An empty tab takes no script.
      }
    },
    /** Resolves once the page has drawn it. */
    async mark(tab: number, m: Mark) {
      if (ports.has(tab)) await Promise.race([chrome.tabs.sendMessage(tab, m, { frameId: 0 }).catch(() => {}), new Promise((ok) => setTimeout(ok, ANSWER_MS))]);
    },
  };
}
