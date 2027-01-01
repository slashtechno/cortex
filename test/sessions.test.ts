// The same tests for every agent, with a real box and a real model, so a difference between them shows.
// Skipped without POUCH_URL, POUCH_TOKEN, POUCH_BOX, and for each agent TEST_FX or TEST_CLAUDE: "<address> <model>",
// or TEST_OPENCODE: "<model>", for what an agent that the user adds can do.
// To run two agents at the same time, give each run a box of its own: the "cortex" command in a box knows one Cortex.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { type Kind, services } from "../server/accounts/kinds.ts";
import { askAddress, askInBox } from "../server/accounts/models.ts";
import { addAccount } from "../server/accounts/store.ts";
import { changeGit } from "../server/boxes/git.ts";
import { createPushKey } from "../server/boxes/keys.ts";
import { openBox, usePouch } from "../server/boxes/live.ts";
import { db } from "../server/db.ts";
import { listSchedules } from "../server/schedules/store.ts";
import { answerAgent } from "../server/sessions/asking.ts";
import type { Item } from "../server/sessions/items.ts";
import { editMessage, sendMessage, stopSession } from "../server/sessions/runs.ts";
import {
  addSession,
  getItem,
  getSession,
  listItems,
  type Session,
  titleFrom,
  updateSession,
} from "../server/sessions/store.ts";
import { answerApproval } from "../server/tools/approvals.ts";
import { answerBoxes } from "../server/tools/gateway.ts";

const { POUCH_URL: url = "", POUCH_TOKEN: token = "", POUCH_BOX: box = "" } = process.env;
const user = "tester";

before(async () => {
  if (!url) return;
  db.prepare("INSERT INTO users (id, name, created_at) VALUES (?, ?, 0)").run(user, user);
  answerBoxes();
  await usePouch(user, { url, token });
});

after(async () => {
  if (url) (await openBox(user, box)).close();
});

for (const [agent, kind, where] of [
  ["fx", "openai", process.env.TEST_FX],
  ["claude", "anthropic", process.env.TEST_CLAUDE],
  ["opencode", "agent", process.env.TEST_OPENCODE && `- ${process.env.TEST_OPENCODE}`],
] as [string, Kind, string | undefined][]) {
  const concurrency = agent === "opencode" ? 2 : true; // each takes 600 MB
  describe(agent, { skip: !url || !where, concurrency, timeout: 90_000 }, () => {
    const [address = "", model = ""] = (where ?? "").split(" ");
    let account: string;
    before(async () => {
      const commands = services.find(({ name }) => name === "OpenCode");
      const input = kind === "agent" ? commands! : { name: agent, kind, url: address };
      const added = addAccount(user, { ...input, key: "" });
      account = added.id;
      // As on the page, where a model is chosen first.
      const { models } =
        kind === "agent" ? await askInBox(added, await openBox(user, box)) : await askAddress(added);
      assert.ok(models.includes(model), models.join(", "));
    });
    /** What Cortex leaves to an agent that the user added. */
    const own = { skip: kind === "agent" };

    const start = (mode: Session["mode"]) => {
      const folder = `/home/dev/test/${crypto.randomUUID().slice(0, 8)}`;
      return addSession({ user_id: user, title: "", box, folder, account_id: account, model, mode });
    };
    const inFolder = async ({ folder }: Session, command: string) =>
      (await (await openBox(user, box)).run(`cd ${folder} && ${command}`)).out.trim();

    test("changes a file and runs a command, and the chat shows both", async () => {
      const session = start("auto");
      sendMessage(
        session.id,
        "With your tool for writing files, create a.txt containing exactly: one. Then run `cat a.txt`. Then reply with the word finished.",
      );
      await idle(session);
      assert.equal(await inFolder(session, "cat a.txt"), "one");
      const items = listItems(session.id);
      const steps = items.filter((item) => item.type === "step").map(({ data }) => data);
      assert.ok(steps.some(({ kind, title, diffs }) => kind === "edit" && title.endsWith("a.txt") && diffs));
      assert.ok(
        steps.some(
          ({ kind, status, output }) => kind === "command" && status === "done" && output?.includes("one"),
        ),
      );
      assert.match(lastText(items), /finished/i);
    });

    test("in Ask, asks before each command and change, and no means no", own, async () => {
      const session = start("ask");
      // One at a time, because OpenCode waits for the user after a no.
      for (const task of [
        "Run `ls`",
        "Run `touch b.txt`",
        "Create c.txt containing hi with your file writing tool",
      ]) {
        sendMessage(session.id, `${task}, once. Do not try again or differently if it is refused.`);
        assert.ok((await answerAll(session, false)).length > 0, `did not ask: ${task}`);
      }
      assert.equal(await inFolder(session, "ls"), "");
    });

    test("gives the session a title, but not over one the user chose", async () => {
      const text = "Reply with one short sentence about why the sky is blue.";
      const [own, other] = [start("auto"), start("auto")];
      updateSession(own.id, { title: titleFrom(text) });
      updateSession(other.id, { title: "Mine" });
      sendMessage(own.id, text);
      sendMessage(other.id, text);
      await until(() => getSession(own.id).title !== titleFrom(text));
      await Promise.all([idle(own), idle(other)]);
      assert.match(getSession(own.id).title, /\w/);
      assert.equal(getSession(other.id).title, "Mine");
    });

    test("signs a commit with a key that is not in the box", async () => {
      createPushKey(user);
      changeGit(user, { sign: "push", name: "Robin Example", email: "robin@example.com" });
      const session = start("ask");
      sendMessage(
        session.id,
        "Run exactly this and nothing else: `git init -q . && echo hi > a && git add a && git commit -qm first`. Then say done.",
      );
      await answerAll(session, true);
      const commit = await inFolder(session, "git log -1 --format='%an %ae' && git cat-file commit HEAD");
      assert.match(commit, /^Robin Example robin@example\.com\n/, chat(session));
      assert.match(commit, /BEGIN SSH SIGNATURE/);
    });

    test("sets a schedule once the user allows it, even after the agent has stopped", async () => {
      const session = start("auto");
      sendMessage(
        session.id,
        `Every weekday at 9:00, send me the message: water the ${agent} plants. Set that up.`,
      );
      await idle(session);
      const saved = () => listSchedules(user).filter(({ text }) => text.includes(`${agent} plants`));
      const approval = listItems(session.id).find((item) => item.type === "approval");
      assert.ok(approval, chat(session));
      assert.deepEqual(saved(), []);
      await answerApproval(approval, true);
      await idle(session);
      const [schedule] = saved();
      assert.match(schedule?.timing ?? "", /^0+ 0?9 \* \* (1-5|1,2,3,4,5|MON-FRI)$/i, chat(session));
      await assert.rejects(answerApproval(getItem(approval.id), true), /already/);
    });

    test("takes a message while it works", async () => {
      const session = start("auto");
      sendMessage(
        session.id,
        "Run `sleep 6; echo one`, then create note.txt containing the word apple. Then add the line `done` to log.txt with `echo done >> log.txt`.",
      );
      await firstStep(session);
      await sleep(1000);
      sendMessage(
        session.id,
        "Change of plan: write banana instead of apple, and run `echo extra >> log.txt` once.",
      );
      await idle(session);
      assert.match(await inFolder(session, "cat note.txt"), /banana/);
      assert.equal(await inFolder(session, "grep -c extra log.txt"), "1", chat(session)); // not done twice
    });

    test("stops when told to, with what it started", async () => {
      const session = start("auto");
      sendMessage(session.id, `Run \`sleep 20; touch late-${session.id}.txt\` in the foreground.`);
      await firstStep(session);
      await sleep(1500);
      await stopSession(session.id);
      assert.equal(getSession(session.id).working, 0);
      assert.equal(await inFolder(session, `pgrep -fc 'sleep 2[0]; touch late-${session.id}'`), "0");
    });

    test("goes on in the agent's own interface, and comes back with what was said there", own, async (t) => {
      const session = start("auto");
      sendMessage(session.id, "My cat is called Biscuit. Reply with only: ok");
      await idle(session);
      const connection = await openBox(user, box);
      const tmux = (command: string) => connection.run(`tmux -L ${session.id} ${command}`);
      t.after(() => tmux("kill-server"));
      const screen = async () => (await tmux("capture-pane -p")).out;
      const shows = async (text: RegExp) => {
        for (let tries = 0; tries < 100; tries++) {
          if (text.test(await screen())) return;
          await sleep(200);
        }
        assert.fail(`Not on the screen: ${text}\n${await screen()}`);
      };
      await connection.run(
        `systemd-run --user --quiet --setenv=PATH="$PATH" --setenv=TERM=xterm-256color tmux -L ${session.id} -D; sleep .5`,
      );
      await tmux(`new-session -d -x 110 -y 40 "~/.local/bin/cortex ${session.id} || sleep 60"`);
      await shows(/Biscuit[\s\S]*(auto mode|auto ·|commands)/);
      await sleep(1000);
      await tmux(
        `send-keys -l 'My dog is called Pepper. List my schedules with your tool for it. Then say only what 40 plus 2 is.'`,
      );
      await sleep(500);
      await tmux("send-keys Enter");
      sendMessage(session.id, "What are my cat and my dog called? Do not use tools.");
      await shows(/\b42\b/);
      await sleep(1000);
      await tmux("kill-server"); // as when the terminal's window is closed
      await idle(session);
      const items = listItems(session.id);
      const said = items.filter((item) => item.type === "user").map(({ data }) => data.text.slice(0, 11));
      assert.deepEqual(said, ["My cat is c", "My dog is c", "What are my"], chat(session));
      assert.ok(
        items.some((item) => item.type === "step" && item.data.title.includes("schedules")),
        chat(session),
      );
      assert.match(lastText(items), /Biscuit[\s\S]*Pepper/, chat(session));
    });

    test("goes back to an earlier message, and undoes the files", async () => {
      const session = start("auto");
      sendMessage(session.id, "My favourite number is 71. Reply with only: ok");
      await idle(session);
      sendMessage(session.id, "Create wrong.txt containing: wrong. My favourite colour is green.");
      await idle(session);
      const second = listItems(session.id).filter((item) => item.type === "user")[1]!;
      await editMessage(session.id, second.id, {
        text: "Without using tools: what is my favourite number, and what is my favourite colour? Say unknown if I never told you.",
        key: "edited",
        undoFiles: true,
      });
      await idle(session);
      assert.equal(await inFolder(session, "ls"), "");
      const answer = lastText(listItems(session.id));
      assert.match(answer, /71/);
      assert.doesNotMatch(answer, /green/i);
    });
  });
}

/** Cuts the box off while both agents work in it. Alone, because it cuts off everything in the box. */
describe("a lost connection", { skip: !url, timeout: 55_000 }, () => {
  test("is carried on from", async () => {
    const sessions = [];
    for (const [kind, where] of [
      ["openai", process.env.TEST_FX],
      ["anthropic", process.env.TEST_CLAUDE],
    ] as [Kind, string | undefined][]) {
      if (!where) continue;
      const [address = "", model = ""] = where.split(" ");
      const account_id = addAccount(user, { name: kind, kind, url: address, key: "" }).id;
      const folder = `/home/dev/test/${crypto.randomUUID().slice(0, 8)}`;
      sessions.push(addSession({ user_id: user, title: "", box, folder, account_id, model, mode: "auto" }));
    }
    await Promise.all(
      sessions.map(async (session) => {
        sendMessage(
          session.id,
          "Run `echo x >> count.txt; sleep 8`, then create after.txt containing the word done.",
        );
        await firstStep(session);
      }),
    );
    await sleep(1500);
    (await openBox(user, box)).close();
    await Promise.all(sessions.map((session) => answerAll(session, true)));
    for (const { folder, id } of sessions) {
      const { out } = await (await openBox(user, box)).run(`cd ${folder}; cat after.txt; ls`);
      assert.match(out, /done/, chat({ id }));
    }
  });
});

/** The whole chat, for when a test fails. */
const chat = ({ id }: Pick<Session, "id">) =>
  JSON.stringify(listItems(id).map((item) => [item.type, item.data]));

const lastText = (items: Item[]) =>
  (items.findLast((item) => item.type === "text")?.data as { text: string })?.text;

async function until(check: () => boolean, limit = 45_000) {
  const end = Date.now() + limit;
  while (!check()) {
    if (Date.now() > end) throw new Error("Waited too long");
    await sleep(50);
  }
}

const firstStep = ({ id }: Session) =>
  until(() => !getSession(id).working || listItems(id).some((item) => item.type === "step"));

/** Waits for the end of the work, and fails with what the chat says went wrong. */
async function idle({ id }: Session) {
  await until(() => !getSession(id).working).catch((error: Error) => {
    throw new Error(`${error.message}: ${chat({ id })}`);
  });
  for (const item of listItems(id))
    if (item.type === "note" && item.data.error) throw new Error(item.data.text);
}

/** Answers everything the agent asks until it is done. Returns what it asked. */
async function answerAll(session: Session, allowed: boolean) {
  const asked: string[] = [];
  while (getSession(session.id).working) {
    for (const item of listItems(session.id))
      if (item.type === "approval" && item.data.answer === "waiting" && answerAgent(item, allowed))
        asked.push(item.data.title);
    await sleep(50);
  }
  return asked;
}
