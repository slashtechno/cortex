// The gate: a verdict per call, and the actions that hold a call until the user decides.
export { check, type GateInput, type GateVerdict } from "./check.ts";
export { openCalls, type OpenCall } from "./calls.ts";
export { ask, settle, closeOpen, notRun, DENIED, type Settled } from "./actions.ts";
