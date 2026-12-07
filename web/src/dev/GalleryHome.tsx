// Gallery states for Home and memory: Needs you, the feed, Load earlier, the empty thread, the meter and the inspector.
import type { ReactNode } from "react";
import type { MemoryState, NeedsYou, TaskView } from "@cortex/shared";
import { NeedsYouList } from "../components/NeedsYou.tsx";
import { Thread } from "../routes/Home.tsx";
import { InspectorBody } from "../components/Inspector.tsx";
import { Meter } from "../routes/settings/Memory.tsx";
import { LocalSwitch } from "../components/connections/LocalSwitch.tsx";

const T = Date.now() - 600_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const NEEDS: NeedsYou = {
  actions: [
    {
      actionId: "g_a1",
      taskId: "t_g",
      taskTitle: "Clean the build folder",
      taskKind: "chat",
      tool: "bash",
      args: { command: "rm -rf build" },
      reason: "Strict asks before every command.",
      waits: "ask",
      createdAt: T,
      expiresAt: null,
    },
    {
      actionId: "g_a2",
      taskId: "t_u",
      taskTitle: "Inbox · 7 Dec",
      taskKind: "scheduled",
      tool: "mcp__mail__send_reply",
      args: { id: "m2", body: "Sending them by 4." },
      reason: "Strict asks before every change through a connection.",
      waits: "stage",
      createdAt: T + 1000,
      expiresAt: T + 86_400_000,
    },
  ],
  failed: [{ runId: "r_g", taskId: "t_f", taskTitle: "Weekly report · Mon 7 Dec", error: "The model did not answer within 5 minutes.", at: T }],
};

const base = { seq: 9, epoch: 0, status: "idle" as const, run: null, usage: { input: 0, cached: 0, output: 0 }, live: null, asks: [], context: null };
const THREAD: TaskView = {
  ...base,
  earlier: 40,
  items: [
    { kind: "post", seq: 2, at: T, label: "routine", title: "Morning brief", text: "Three meetings today; the first at 09:30. [Open the agenda](/files?path=projects/home/agenda.md).", notify: true },
    { kind: "post", seq: 5, at: T + 60_000, label: "watch", title: "Inbox", text: "Dana asks for the **Q3 numbers** by 4pm. A reply is staged.", scheduleId: "w_g", taskId: "t_u", notify: true },
    {
      kind: "post",
      seq: 6,
      at: T + 90_000,
      label: "watch",
      title: "Status page",
      text: "2 new.",
      items: ["The API is degraded in eu-west.", "Maintenance is planned for Sunday 02:00 UTC."],
      scheduleId: "w_s",
      notify: true,
    },
    { kind: "post", seq: 8, at: T + 120_000, label: "routine", title: "Weekly report", text: "The weekly report is in `report.md`: 14 tasks closed, 3 open.", taskId: "t_f", notify: false },
  ],
};
const EMPTY: TaskView = { ...base, earlier: 0, items: [] };
const LOADED: MemoryState["loaded"] = { tokens: 410, budget: 500, notes: 9, more: 3 };

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="font-mono text-1 text-ink-3">{title}</h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}

export function HomeGallery() {
  return (
    <>
      <Section title="needs you: an ask, a staged call, a failed run">
        <NeedsYouList data={NEEDS} projectOf={(id) => (id === "t_g" ? "Website" : "General")} />
      </Section>
      <Section title="home feed with load earlier">
        <Thread view={THREAD} onLoadEarlier={async () => (await sleep(400), Promise.reject(new Error("Cortex is unreachable. Check the connection and try again.")))} />
      </Section>
      <Section title="home feed: empty">
        <Thread view={EMPTY} />
      </Section>
      <Section title="memory meter, near the budget">
        <div className="max-w-xl">
          <Meter loaded={LOADED} />
        </div>
      </Section>
      <Section title="task inspector">
        <div className="max-w-md rounded-2 border border-rule p-5">
          <InspectorBody
            context={{
              notes: [
                { id: "n1", kind: "instruction", text: "Reply in short paragraphs." },
                { id: "n2", kind: "fact", text: "Prefers metric units." },
              ],
              more: 3,
              skills: [{ name: "weekly-report", description: "How to write the weekly report" }],
            }}
          />
        </div>
        <div className="mt-3 max-w-md rounded-2 border border-rule p-5">
          <InspectorBody context={null} />
        </div>
      </Section>
      <Section title="connection: local network address">
        <div className="max-w-xl">
          <LocalSwitch name="mail" host="127.0.0.1:8899" checked={false} onChange={async () => {}} />
          <LocalSwitch name="mail" host="192.0.2.20:3000" checked onChange={async () => {}} />
        </div>
      </Section>
    </>
  );
}
