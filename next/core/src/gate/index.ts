// The gate: a verdict per call, and the actions that hold a call until the user decides or applies it.
export { check, type GateInput, type GateVerdict, type GateContext } from "./check.ts";
export { parseCommand, readOnlyCommand } from "./parse.ts";
export { openCalls, type OpenCall } from "./calls.ts";
export { ask, stage, settle, closeOpen, notRun, staged, DENIED, type Settled } from "./actions.ts";
