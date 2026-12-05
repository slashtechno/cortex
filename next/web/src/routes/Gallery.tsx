// Every component in every state, for review and screenshot comparison. Development builds only.
import type { TaskView } from "@cortex/shared";
import { Entry } from "../components/Entry.tsx";
import { StatusGlyph, type State } from "../components/Status.tsx";
import { Composer } from "../components/Composer.tsx";
import { Log } from "./Task.tsx";

const STATES: State[] = ["running", "waiting", "failed", "done", "staged", "idle"];

const VIEW: TaskView = {
  seq: 9,
  epoch: 0,
  status: "running",
  run: { id: "r", trigger: "message", model: "gemma4:e2b" },
  usage: { input: 120, cached: 900, output: 340 },
  live: { runId: "r", text: "Streaming text with a **bold** word and a price of $5 and $6, then math $x^2$", thinking: "" },
  items: [
    { kind: "user", seq: 1, text: "Summarize the three newest emails and draft replies." },
    { kind: "tool", seq: 2, callId: "a", tool: "bash", args: {}, state: "ok", output: "ls inbox · 3 files" },
    { kind: "tool", seq: 3, callId: "b", tool: "read", args: {}, state: "error", output: "No such file" },
    { kind: "assistant", seq: 4, text: "## Summary\n\n- Invoice from the landlord, due **Friday**\n- A meeting moved to `14:00`\n\n```ts\nconst total = 5 + 6;\n```\n\n$$\\int_0^1 x\\,dx = \\tfrac12$$" },
    { kind: "notice", seq: 5, source: "system", text: "Stopped." },
    { kind: "error", seq: 6, text: "Ollama 500: model failed to load" },
  ],
};

export function Gallery() {
  return (
    <div className="mx-auto max-w-[calc(var(--margin)+var(--measure)+2*var(--gutter))] px-[var(--gutter)] py-10">
      <h1 className="text-5 font-semibold">Gallery</h1>
      <section className="mt-8">
        <h2 className="font-mono text-1 text-ink-3">states</h2>
        <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2">{STATES.map((s) => <StatusGlyph key={s} state={s} withWord />)}</div>
        <div className="mt-6">{STATES.map((s) => <Entry key={s} label={s} state={s}><p className="text-3">An entry in the {s} state.</p></Entry>)}</div>
      </section>
      <section className="mt-8">
        <h2 className="font-mono text-1 text-ink-3">log</h2>
        <div className="mt-3"><Log view={VIEW} /></div>
      </section>
      <section className="mt-8">
        <h2 className="font-mono text-1 text-ink-3">composer</h2>
        <div className="mt-3 space-y-3">
          <Composer placeholder="Reply" onSend={async () => {}} />
          <Composer placeholder="Fails" running onStop={() => {}} onSend={async () => { throw new Error("Cortex is unreachable. Check the connection and try again."); }} />
        </div>
      </section>
    </div>
  );
}
