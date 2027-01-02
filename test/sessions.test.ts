// The same tests for every agent, with a real box and a real model, so a difference between them shows.
// Skipped without POUCH_URL, POUCH_TOKEN, POUCH_BOX, and for each agent TEST_OPENCODE (an API key, which runs in OpenCode),
// TEST_CLAUDE or TEST_CODEX: "<address> <model>". The address for Codex is one that the box can reach.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { accountFolder, type Kind, services } from "../server/accounts/kinds.ts";
import { askAddress, askInBox } from "../server/accounts/models.ts";
import { addAccount } from "../server/accounts/store.ts";
import { changeGit } from "../server/boxes/git.ts";
import { createPushKey } from "../server/boxes/keys.ts";
import { openBox, usePouch } from "../server/boxes/live.ts";
import { quote } from "../server/boxes/shell.ts";
import { db } from "../server/db.ts";
import { installed } from "../server/engines/install.ts";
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
  ["opencode", "openai", process.env.TEST_OPENCODE],
  ["claude", "anthropic", process.env.TEST_CLAUDE],
  ["codex", "agent", process.env.TEST_CODEX],
] as [string, Kind, string | undefined][]) {
  // Each OpenCode takes 400 MB.
  describe(agent, {
    skip: !url || !where,
    concurrency: agent === "opencode" ? 3 : true,
    timeout: 120_000,
  }, () => {
    const [address = "", model = ""] = (where ?? "").split(" ");
    let account: string;
    before(async () => {
      const codex = services.find(({ name }) => name === "ChatGPT")!;
      const service = { openai: "Another server", anthropic: "Anthropic" }[kind as string] ?? "ChatGPT";
      const added = addAccount(user, { name: agent, service, url: kind === "agent" ? "" : address, key: "" });
      account = added.id;
      const live = await openBox(user, box);
      if (kind === "agent") {
        // In place of a plan, Codex gets a server of its own. Signing in would be done by hand.
        const config = `model = "${model}"\nmodel_provider = "test"\n[model_providers.test]\nname = "Test"\nbase_url = "${address}"\nwire_api = "responses"\n`;
        const folder = accountFolder(account);
        await live.run(`mkdir -p ${folder} && printf %s ${quote(config)} > ${folder}/config.toml`);
        await live.run(codex.install!);
      } else await installed(added, live);
      // As on the page, where a model is chosen first.
      const { models } = kind === "agent" ? await askInBox(added, live) : await askAddress(added);
      assert.ok(models.includes(model), models.join(", "));
    });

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
        "With your tool for writing or patching files, and not with a command, create a.txt containing just the word one, then run `cat a.txt`. Then reply with the word finished.",
      );
      await idle(session);
      assert.equal(await inFolder(session, "cat a.txt"), "one");
      const items = listItems(session.id);
      const steps = items.filter((item) => item.type === "step").map(({ data }) => data);
      assert.ok(
        steps.some(({ kind, title, diffs }) => kind === "edit" && title.endsWith("a.txt") && diffs),
        chat(session),
      );
      assert.ok(
        steps.some(
          ({ kind, status, output }) => kind !== "edit" && status === "done" && output?.includes("one"),
        ),
        chat(session),
      );
      assert.match(lastText(items), /finished/i);
    });

    test("in Ask, asks before each change, and no means no", async () => {
      const session = start("ask");
      // One at a time, because OpenCode waits for the user after a no.
      for (const task of [
        // Codex runs commands where they can change nothing, and asks only for what needs more.
        ...(agent === "codex" ? [] : ["Run `touch b.txt`"]),
        agent === "codex"
          ? "Create c.txt containing hi with apply_patch"
          : "Create c.txt containing hi with your tool for writing files, not with a command",
      ]) {
        sendMessage(session.id, `${task}, once. Do not try again or differently if it is refused.`);
        assert.ok((await answerAll(session, false)).length > 0, `did not ask: ${task}`);
      }
      assert.equal(await inFolder(session, "ls"), "");
    });

    // Codex only sends the first message as a title.
    const named = { skip: agent === "codex" };
    test("gives the session a title, but not over one the user chose", named, async () => {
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

    test("goes back to an earlier message, and undoes the files", async () => {
      const session = start("auto");
      sendMessage(session.id, "My favourite number is 71. Reply with only: ok");
      await idle(session);
      sendMessage(
        session.id,
        "My favourite colour is green. Create wrong.txt with just the word hello in it.",
      );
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
    for (const [service, where] of [
      ["Another server", process.env.TEST_OPENCODE],
      ["Anthropic", process.env.TEST_CLAUDE],
    ] as [string, string | undefined][]) {
      if (!where) continue;
      const [address = "", model = ""] = where.split(" ");
      const account_id = addAccount(user, { name: service, service, url: address, key: "" }).id;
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
