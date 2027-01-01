# Working on Cortex

Cortex is a self-hosted home for AI agents, for one person. Each session is Claude Code, fx or
another agent working in a box, a small Linux machine made by [pouch](https://github.com/slashtechno/pouch).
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
5. **Any model, agent, account or computer.** What is special about Claude Code or fx stays in its
   engine's file. Any other agent is an entry in a list, without code. No sizes, names or time limits that fit one machine.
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
- **A setting lives on what it changes,** and in one place, with one exception. A box decides what Cortex lets
  in and out of it (`server/boxes/store.ts`), because its sessions share all they have. A session decides how it works: model, mode,
  folder. Settings holds what is shared by all.
  The exception is what a new session starts with, model and mode: the one in Settings, unless the box has its own, unless the user
  picks another, for a session or a schedule (`startWith` in `server/sessions/defaults.ts`). Each level can go back to the one above. What a box forbids is not
  layered: a session that could lift it would make it worthless.
- **Nothing happens by a rule the user cannot see.** No choice is copied from what was used last, or guessed.
- **Plan sign-ins belong to the agent.** The user signs in to it inside a box.
  Cortex never reads, stores or passes on a Claude or ChatGPT sign-in. API keys stay in
  Cortex: Claude Code and fx reach their model through Cortex, which adds the key, so no key enters a box. Another agent
  keeps its own keys, in the box.
- **Everything belongs to one user,** and a request for somebody else's thing gets "not found".
  Each user connects to pouch themselves, so pouch keeps their boxes apart. The only role is admin,
  who adds and removes people.
- **Cortex installs Claude Code and fx itself,** in fixed versions and its own folder of the box. Another agent is installed by
  the command in its account, and is the user's own: it uses the settings and sign-in it has in the box.
- **Cortex can be taken out of a box.** Everything it puts there is in `~/.cortex`, except the `cortex`
  command, sockets in `/tmp`, Chromium for the box's browser, and files the user asked for:
  attachments in `~/uploads`, and those of mail. Something new outside it must be added to `server/boxes/scripts.ts`.
- **Claude Code is for Claude models,** and fx for all others. From February 16, 2027 Claude Code's Auto
  mode no longer checks what other models do. Every other agent goes through the Agent Client Protocol, in `engines/agent.ts`.
- **Every engine looks the same in the chat.** An engine turns what its agent reports into
  Cortex's own events, and the UI never asks which engine it is. What agents do differently,
  Cortex does itself (undoing file changes, with a copy of the folder for each message), or every session goes without. A difference that
  cannot be removed is said where the user chooses.
- **Keys that act as the user stay in Cortex.** A box asks for each Git signature, over SSH's own agent protocol
  to push and through `gpg.program` to sign. Git over HTTPS would need the password itself in the box, so
  Cortex does not do it.
- **One setup for web and terminal.** `cortex` in a box opens a session of Claude Code or fx in the agent's own interface, with
  exactly what the web uses: `setupFor` in its engine file. The two take turns, because an agent's saved
  conversation has room for one writer. What was said there comes back through the same reader.
- **Two browsers.** The box's own (`server/boxes/browser.sh`) is signed in nowhere, and is
  agent-browser, which sends out live pictures by itself. To change it: that file, `boxes/watch.ts`, which passes the
  pictures on, and the two lines about it in `sessions/instructions.ts`. The
  user's own is reached through the extension. Chrome lets it into every site, so it checks its own list
  (`extension/sites.ts`), and inside the page again that the tab is still on that site, in the same step as what it does there. Only a click by the user in the extension adds a
  site, so neither an agent nor Cortex itself can. It never tells Cortex about a tab on another site.
- **Any pouch server.** Cortex connects through the approval page every pouch server has, and
  never knows how the user signs in to pouch.
- **One unit per session.** An agent runs as a systemd unit named after its session. An old one is
  stopped before the next starts, and one in a terminal is waited for. Without this, a lost connection leaves two agents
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
