# Working on Cortex

Cortex is a self-hosted home for AI agents, for one person. Each session is Claude Code, Codex,
OpenCode or another agent working in a box, a small Linux machine made by [pouch](https://github.com/slashtechno/pouch).
Cortex starts sessions, shows them, runs them on a schedule, and gives them mail, calendar,
memory and the user's own browser. It never runs a model itself.

Its owner is a hobbyist who wants to read, maintain and re-architect all of it by hand.

Read [docs/developing.md](docs/developing.md) first: it has the commands, the folders, what happens to a message, how to add
things, and the tests. This page has the rules.

## Pillars

When two conflict, the earlier one wins.

1. **A hobbyist can maintain it.** One folder per feature. Plain functions and plain SQL, read
   from top to bottom. If a part cannot be explained in a few sentences, simplify it before
   adding anything.
2. **It just works.** A closed laptop, a lost connection or a restart never loses work or runs
   it twice.
3. **Everything is visible and yours.** Files, chats, schedules and memories can be seen,
   edited, exported and deleted.
4. **Real boundaries.** Agents work inside boxes. Mail, calendar and browser control stay in
   Cortex, which asks before they change anything. What is not protected is said plainly.
5. **Any model, agent, account or computer.** What is special about Claude Code stays in its
   engine's file. Every other agent is an entry in a list, without code, and none of them is the favourite. No sizes, names or time limits that fit one machine.
6. **Few features, all finished.** Ask what breaks without it. Another product having it is not a reason.
7. **Use maintained libraries, but do not build around them.** Each is used in one place and can
   be replaced there.
8. **Polish through simplicity.** See below.
9. **No AI theatre.** Proactive work is a schedule the user can see. No personas, and no agent
   that manages other agents.
10. **Test what would hurt if it broke.** Few tests, each for something a user would notice.

## Rules that follow

- **No hidden limits.** A limit that can stop work says so in the chat, by name, with a way to
  change it there.
- **A setting lives on what it changes,** and in one place:
  - Settings has what all boxes share.
  - A box has what Cortex lets in and out of it (`server/boxes/store.ts`). Its sessions share all they have, so none of them can lift that.
  - A session has how it works: model, mode, folder.

  Only the model and mode of a new session have more than one place, and the last one that is set counts: Settings, the box, what the
  user picks for that session or schedule (`startWith` in `server/sessions/defaults.ts`).
- **Nothing happens by a rule the user cannot see.** No choice is copied from what was used last, or guessed.
- **Plan sign-ins belong to the agent.** The user signs in to it inside a box, in the agent's own way.
  Cortex never reads, stores or passes on such a sign-in. API keys stay in Cortex: agents reach their model through Cortex,
  which adds the key, so no key enters a box, and each box can have it off.
- **Each account has a folder of its own in a box,** `~/.cortex/accounts/<id>`, and all are equal. Changing accounts means starting the
  agent with another folder. The user's own `claude`, `codex` and so on are never touched, and their chats are not in Cortex.
- **What should outlive an agent is in Cortex:** memories, skills, connections, schedules, approvals and chats. An agent's own
  memory and schedules are off in Cortex's sessions, where it has a setting for that.
- **Everything belongs to one user,** and a request for somebody else's thing gets "not found".
  Each user connects to pouch themselves, so pouch keeps their boxes apart. The only role is admin,
  who adds and removes people.
- **Cortex installs the agents on its list by itself,** with the command in their entry, in fixed versions and its own folder of the box
  where they allow that. What the user entered for "Another agent" runs only when they set it up.
- **Cortex can be taken out of a box.** Everything it puts there is in `~/.cortex`, except the `cortex`
  command, the variables the user sets (`/etc/environment`), sockets in `/tmp`, Bun's cache of what that command needs, Chromium for the box's browser, agents that only install elsewhere, and
  files the user asked for: attachments in `~/uploads`, and those of mail. Something new outside it must be added to
  `server/boxes/scripts.ts`.
- **One way for every agent:** the Agent Client Protocol, version 2 where the agent has it. Claude Code is the exception, through its Agent
  SDK, until it has the protocol itself. What one agent needs is data in its entry in `accounts/kinds.ts`, and an
  account only keeps the name of its entry. A plan runs in its maker's own agent, and an API key in OpenCode, or in Claude Code if it is from Anthropic.
- **Cortex does not do the agent's work:** compacting, commands after a `/`, tools for files. It passes on what the agent offers.
- **Every engine looks the same in the chat.** An engine turns what its agent reports into
  Cortex's own events, and the UI never asks which engine it is. What agents do differently,
  Cortex does itself (undoing file changes, with a copy of the folder for each message), or every session goes without. A difference that
  cannot be removed is said where the user chooses.
- **Keys that act as the user stay in Cortex.** A box asks for each Git signature, over SSH's own agent protocol
  to push and through `gpg.program` to sign. Git over HTTPS would need the password itself in the box, so
  Cortex does not do it.
- **`cortex` in a terminal is another view of the same session,** live beside the page. The agent runs once, in Cortex's care, so nothing is
  handed over and nothing has to catch up. Approvals are answered on the page only, because any program in the box can use the terminal's way in.
- **Two browsers.** The box's own (`server/boxes/browser.sh`) is signed in nowhere, and is
  agent-browser, which sends out live pictures by itself. To change it: that file, `boxes/watch.ts`, which passes the
  pictures on, and the two lines about it in `sessions/instructions.ts`. The
  user's own is reached through the extension. Chrome lets it into every site, so it checks its own list
  (`extension/sites.ts`), and inside the page again that the tab is still on that site, in the same step as what it does there. Only a click by the user in the extension adds a
  site, so neither an agent nor Cortex itself can. It never tells Cortex about a tab on another site.
- **Any pouch server.** Cortex connects through the approval page every pouch server has, and
  never knows how the user signs in to pouch.
- **One unit per session.** An agent runs as a systemd unit named after its session. An old one is
  stopped before the next starts. Without this, a lost connection leaves two agents
  working on the same files.
- **Notion and the like are presets:** entries in the list of MCP servers, with no code of
  their own.
- **Precedent is not a reason,** and neither is an existing comment. If the better way means
  rearranging what is there, rearrange it.
- **Comments say why,** in a line, where it is not obvious.
- **No personal data in the repo:** no real names, addresses, hostnames or text from live data.
  Fixtures use `example.com`.

## Words

One word for each thing, in the UI, the code and the docs.

| Word              | Means                                                          | Not                   |
| ----------------- | -------------------------------------------------------------- | --------------------- |
| session           | a conversation with an agent, working in a folder of a box     | task, thread, run     |
| chat              | what is on the screen of a session                             | conversation, log     |
| message           | what the user or another session sends                         | prompt                |
| memory            | what every session is told, in every box                       | note, rule            |
| skill             | how to do something, which agents read when a task needs it    | how-to                |
| connection        | what agents can use besides their box: mail, a calendar, MCP   | integration, plugin   |
| step              | one thing an agent did: a command, a change, a tool call       | action, tool use      |
| box               | a machine of the pouch server                                  | sandbox, container    |
| account           | where models come from: a plan, a key or an address            | provider              |
| approval          | the agent wants to do something, and the user decides          | question, permission  |
| question          | the agent wants to know something                              | elicitation           |
| effort            | how hard the model thinks, in the agent's own steps            | reasoning, thinking   |
| context           | what the agent keeps in mind, in tokens                        | window, memory        |
| allow, refuse     | the two answers to an approval                                 | approve, deny, reject |
| create            | a new thing that did not exist                                 | make, add             |
| add               | something that exists already, such as an account or a person  | create                |
| delete            | gone for good                                                  | remove                |
| remove            | Cortex lets go of it, and it may live on elsewhere             | delete                |
| Auto, Ask         | a model checks what the agent does, or the user is asked first | permission mode       |
| sign in, sign out |                                                                | log in, authenticate  |

## Polish through simplicity

- Colours have jobs, and live in `web/src/theme.ts`, taken from Radix's scales. Surfaces are layered in
  small steps, never plain white. Soften surfaces, never text.
- Another tab, setting or longer word must fit without touching CSS: let things wrap, shrink or scroll, and
  never size one for what is in it today. Use Mantine's component and its sizes before writing CSS.
- One main action in a view gets the accent. A status has an icon and a word, not only a colour.
- Few controls at once. What most tasks do not need goes behind one button, and shows as a tag
  while it is on.
- Group with space first, then a faint line, then a box.
- Pages are made of components and carry no styling. A confirm dialog's button is our `Button`.
  Every dropdown is `Picker`; a list that can grow has search.
- Every action answers at once, every error is visible, and typed text is never lost.
- It works from 360 px wide, by keyboard, and in light and dark. Icons are lucide, never emoji.
- Text says what a thing does, in a short line. It never defends a design.
