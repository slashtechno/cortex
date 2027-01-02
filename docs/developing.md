# Changing the code

You need Node 26 or newer, and macOS, Linux or WSL. Docker is not needed.

```sh
git clone https://github.com/slashtechno/cortex && cd cortex
npm install
npm run dev
```

Open the link it prints and choose a password. The page reloads as you edit, and the server restarts. That "web/dist" is not found does not matter
here. Its data is in `data/`:
delete that folder to start over, or set `CORTEX_DATA` to use another.

You can look at every page like this. To have an agent do something you also need a pouch server, which can be
[the one in Docker](install.md#everything-on-one-computer), and an account for models.

Before you send a change:

```sh
npm run format   # writes the formatting
npm run check    # types and mistakes
npm test         # takes seconds
npm run build    # the page, and the extension
```

## Where things are

The server is TypeScript that Node runs as it is, with one SQLite file. The page is React, with components from
[Mantine](https://mantine.dev). There is no code generator, no framework of our own and no build step for the server.

```
server/sessions      sessions and their chats. runs.ts keeps an agent working
server/engines       how to talk to agents: claude.ts for Claude Code, and agent.ts for all others
server/accounts      where models come from
server/boxes         pouch, the SSH connection to a box, files, terminals, Git keys
server/connections   mail, calendars, MCP servers, the user's own browser
server/tools         what agents can use of Cortex, and approvals.ts, which decides what asks first
server/schedules     messages that are sent by themselves
server/memories      what every session is told, and skills
server/auth          signing in, and who may use Cortex
server/push          notifications
server/skills        the skills that come with Cortex, a folder with a SKILL.md for each
server/migrations    the database's tables
web/src              the page: a folder for each part, shared pieces in components, requests in lib
extension            runs in the user's own browser
test                 a file for each subject
```

A folder of the server has up to three usual files: `store.ts` is its SQL, `api.ts` answers the page, and `tools.ts` is
what agents can do. To find the code for something you see on the page, search `web/src` for its text. The request next to
it, such as `api.memories.$post`, leads to the `api.ts` with that path. The page takes its types from the server, so if
you change an answer, `npm run check` shows what else has to change.

Good files to read first: `server/memories/` is a whole feature in three short files. `web/src/settings/memory.tsx` is its page.
Then `server/engines/engine.ts`, which is what Cortex and an agent say to each other, and `server/sessions/runs.ts`, with the next
part beside it. The server starts in `server/main.ts`, and `server/api.ts` lists every `api.ts`.

## What happens to a message

1. The page posts it. `sendMessage` in `runs.ts` writes it to the chat, and starts `work` if the agent is not working already.
2. `work` connects to the box, starts the agent there over SSH, and goes round until every message is answered. If the
   connection breaks, it connects again and has the agent carry on. After a restart of Cortex, `resumeSessions` does the
   same. An agent that cannot say whether it still runs something stays open after its reply, for an hour or as set for the box.
3. The engine turns what the agent says into events that are the same for every agent. `writer.ts` saves them as rows of
   the chat. What an agent says about itself (its commands, efforts and context) is not part of the chat: the last of each is in the table `reports`.
4. `changes.ts` passes each saved row on to every open page, through `/events` in `server/api.ts` to `web/src/lib/live.ts`, and to `cortex` in a terminal (`sessions/terminal.ts`). A page that
   was away loads the rows again.
5. Before a command or edit of its own, an agent may wait for an answer: `askUser`. So it does for a question to the user: `askQuestion`. For a tool of Cortex it does not wait.
   It is told to go on, and Cortex does the thing itself once the user allows it: `askForTool`. All three are in `asking.ts`. What has to ask, and what follows from the answer, is in
   `tools/approvals.ts`.

In the box, each agent is a systemd service named after its session, so stopping it also stops everything it started.
`server/engines/process.ts` is all of that. To look at it from a terminal of the box:

```sh
systemctl --user status 'cortex-*'             # the agents that run, and their programs
systemctl --user stop cortex-<session id>      # ends one
```

What an agent says goes to its chat, not to the log of systemd. Apps that should go on running are kept by pouch's `box keep`.

Agents reach Cortex's tools and models through the same SSH connection. `server/tools/gateway.ts` answers them.

## When something goes wrong

A message that the agent never got says "Not sent" in the chat, with the reason below it. The same problem is in Cortex's log, as
`Session <id>:` with where in the code it happened. "Export" in the menu of a session, with everything, gives you all rows of its chat.

## Adding things

**An agent to the list.** Copy the entry of ChatGPT in `services`, in `server/accounts/kinds.ts`, and change its name and
commands. The comment above `AgentCommands` there says what each is for. The agent has to speak
[ACP](https://agentclientprotocol.com), go on with a chat after it was closed, and use MCP servers over HTTP. Also look at:

- **Cortex's own tools.** Cortex asks about them, so the agent must not. Turn off its own memory and schedules too. `codexConfig`
  does this for Codex.
- **How it names those tools.** If a chat shows them oddly, add its way to `toolOfServer` in `reader.ts`.
- **An API key** instead of a sign-in needs the kind `openai`, as the entries with `withKey` have.
- **A test.** Add it to the list at the top of `sessions.test.ts`, and run that with a real box.

`server/engines/offer.ts` starts an agent and asks which models it has, and `agent.ts` runs its conversation. Below it, `acp.ts` speaks version 2 of the protocol, `acp-v1.ts` translates for agents that only have version 1,
`reader.ts` turns what they say into rows of the chat, `reports.ts` takes out what they say about themselves, and `form.ts` their questions.

**What `cortex` shows in a terminal.** `server/boxes/chat.tsx` is a React page for the terminal, made with
[Ink](https://github.com/vadimdemedes/ink). Cortex copies it to each box, where Bun runs it and fetches Ink.

**A connection.** Another mail provider or MCP server is an entry in `server/connections/presets.ts`. A new kind takes more:

1. In `store.ts`, what it has to remember.
2. In `presets.ts`, its name in the list.
3. In `api.ts`, the fields of its form, and a check that they are right.
4. A file with its tools, as `calendar.ts` has, and a line in `toolsOf` in `tools.ts`.
5. A file in `web/src/connections/` with its icon and fields, as `calendar.tsx` has, and its name in `kinds` in
   `web/src/settings/connections.tsx`. A field no other kind has also goes in the lists in `fields.tsx`.

**A tool for agents.** Write it in the `tools.ts` of its feature, in the list that is there:

```ts
tool({
  name: "count_memories",
  description: "Says how many memories the user has.",
  input: z.object({}),
  run: (_input, { user_id }) => String(listMemories(user_id).length),
}),
```

Agents see it the next time they start. `server/tools/list.ts` joins the lists. A tool that changes something also needs `asks`,
which returns what the user reads before allowing it. Without `asks` it is never asked about. `save_memory` in
`server/memories/tools.ts` is an example.

**A setting.** One value for a user needs no new table: `getSetting` and `setSetting` in `server/db.ts` keep it under a name.
For one of a box, add it to `Choices` and its default to `usual` in `server/boxes/store.ts`, to the check in `server/boxes/api.ts`, and to
`web/src/box/box-settings.tsx`. `choicesOf(user, box)` reads it where it matters.

**A field of something that is saved.** Add it to the table (see below), to the type and the SQL in `store.ts`, and to the check in
`api.ts`. `npm run check` then finds the rest, but it cannot see into SQL: a field that is missing there fails when you save.

**A change to the database.** Add a file to `server/migrations` with the next number. It runs once, when
Cortex starts. Do not change a file that somebody may have run already. A table with things of a user needs `user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE`. When you save to it, call
`changed(userId, "labels")`: every open page then loads what it keeps under the key `["labels"]` again.

**The extension.** Add a browser for this in Settings, Connections, and download the extension there. Put the
`cortex.json` from that zip in `extension/public`. It has the link to your Cortex, and git ignores it. Then run
`npm run build`, and load the folder `extension/dist` in `chrome://extensions` with "Load unpacked". Press its reload
button there after each build.

## Tests

`npm test` needs no box and no model. One file at a time:

```sh
node --import ./test/setup.ts --experimental-test-module-mocks --test test/schedules.test.ts
```

`setup.ts` gives each file a database of its own, so no test touches yours.

`boxes.test.ts` and `sessions.test.ts` use a real box, and skip what you do not name. Run them if you change `server/boxes`,
`server/engines` or `runs.ts`. Use a box that is only for tests:

```sh
export POUCH_URL=https://pouch.example.com POUCH_BOX=test
export POUCH_TOKEN=...    # after "pouch login", in pouch's config.json. "pouch status" says where that is
export TEST_OPENCODE="http://localhost:11434/v1 qwen3-coder"    # the address and name of a model that needs no key
npm test
```

The top of `sessions.test.ts` has the names for the other agents. The model has to be good at using tools, or the tests
fail because of it.

`npm run screenshots` makes the pictures in the README again, of an invented person. It needs Chrome.

## Before you change how it works

[AGENTS.md](../AGENTS.md) has the rules the code follows, for people and agents alike: what Cortex promises, what it leaves out,
which word is used for what, and how the page should look.
