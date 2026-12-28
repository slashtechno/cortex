// Which DevTools commands Cortex may send and which events it hears. The cookie, storage and network commands are left out as not needed; a script Cortex sends can still read what the page's own can.

const COMMANDS = new Set([
  "Accessibility.enable",
  "Accessibility.getFullAXTree",
  "DOM.describeNode",
  "DOM.enable",
  "DOM.focus",
  "DOM.getBoxModel",
  "DOM.getContentQuads",
  "DOM.getDocument",
  "DOM.getFrameOwner",
  "DOM.getNodeForLocation",
  "DOM.requestNode",
  "DOM.resolveNode",
  "DOM.scrollIntoViewIfNeeded",
  "DOMSnapshot.captureSnapshot",
  "Input.dispatchKeyEvent",
  "Input.dispatchMouseEvent",
  "Input.insertText",
  "Page.captureScreenshot",
  "Page.createIsolatedWorld",
  "Page.enable",
  "Page.getFrameTree",
  "Page.getLayoutMetrics",
  "Page.getNavigationHistory",
  "Page.handleJavaScriptDialog",
  "Page.navigate",
  "Page.navigateToHistoryEntry",
  "Page.reload",
  "Page.screencastFrameAck",
  "Page.setLifecycleEventsEnabled",
  "Page.startScreencast",
  "Page.stopScreencast",
  "Runtime.callFunctionOn",
  "Runtime.enable",
  "Runtime.getProperties",
  "Runtime.evaluate",
  "Runtime.releaseObject",
  "Runtime.releaseObjectGroup",
  "Runtime.runIfWaitingForDebugger",
  "Target.setAutoAttach",
]);
/** Asked for by agent-browser at every start and not needed; answered with nothing. */
const IGNORED = new Set(["Network.enable", "WebMCP.enable"]);

export const commandPolicy = (method: string): "send" | "ignore" | "refuse" => (COMMANDS.has(method) ? "send" : IGNORED.has(method) ? "ignore" : "refuse");

/** Commands of the pane that shows the user the page: watching changes nothing, so they never take a tab from the task. */
export const watches = (method: string) => /^Page\.(start|stop)Screencast$|^Page\.screencastFrameAck$/.test(method);

/** Commands that set a session up, repeated when the debugger attaches again. */
export const setsUp = (method: string) => method.endsWith(".enable") || method === "Page.startScreencast" || method === "Target.setAutoAttach" || method === "Page.setLifecycleEventsEnabled";

/** Fetch is the extension's own hold on navigations, and Network events carry headers. */
export const eventPassed = (method: string) => !/^(Fetch|Network|Storage)\./.test(method);
