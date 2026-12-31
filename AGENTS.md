# Working on Cortex

Cortex is a self-hosted home for AI agents, for one person. Each session is Claude Code or fx
working in a box, a small Linux machine made by [pouch](https://github.com/slashtechno/pouch).
Cortex starts sessions, shows them, runs them on a schedule, and gives them mail, calendar,
memory and a browser. It never runs a model itself.

Its owner is a hobbyist who wants to read, maintain and re-architect all of it by hand.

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
5. **Any model, account or computer.** What is special about Claude or fx stays in that
   engine's file. No sizes, names or time limits that fit one machine.
6. **Few features, all finished.** Ask what breaks without it. Another product having it, or an
   older Cortex having it, is not a reason.
7. **Use maintained libraries, but do not build around them.** Each is used in one place and can
   be replaced there.
8. **Polish through simplicity.** See below.
9. **No AI theatre.** Proactive work is a schedule the user can see. No personas, and no agent
   that manages other agents.
10. **Test what would hurt if it broke.** Few tests, each for something a user would notice.

## Rules that follow

- **No hidden limits.** A limit that can stop work says so in the chat, by name, with a way to
  change it there. There is no page of limits.
- **A setting lives on what it changes:** the session, the box or the schedule. Settings holds
  only what is shared by all of them. There are no default settings: a new session starts with
  the last choices.
- **Plan sign-ins belong to the agent.** The user signs in to Claude Code or fx inside a box.
  Cortex never reads, stores or passes on a Claude or ChatGPT sign-in. API keys are kept by
  Cortex and given to the boxes that use them.
- **Every engine looks the same in the chat.** An engine turns what its agent reports into
  Cortex's own events, and the UI never asks which engine it is. What agents do differently,
  Cortex does itself (undoing file changes), or every session goes without. A difference that
  cannot be removed is said where the user chooses.
- **Any pouch server.** Cortex connects through the approval page every pouch server has, and
  never knows how the user signs in to pouch.
- **One service per session.** An agent runs as a systemd unit named after its session, and the
  unit is stopped before it is started. Without this, a lost connection leaves two agents
  working on the same files.
- **Notion and the like are presets:** entries in the list of MCP servers, with no code of
  their own.
- **Precedent is not a reason,** and neither is an existing comment. If the better way means
  rearranging what is there, rearrange it.
- **Comments say why,** in a line, where it is not obvious.
- **No personal data in the repo:** no real names, addresses, hostnames or text from live data.
  Fixtures use `example.com`.

## Polish through simplicity

- Colours have jobs, and live in `web/src/theme.ts`. Surfaces are layered in small steps, never
  plain white on white. Soften surfaces, never text.
- One main action in a view gets the accent. A status has an icon and a word, not only a colour.
- Few controls at once. What most tasks do not need goes behind one button, and shows as a tag
  while it is on.
- Group with space first, then a faint line, then a box.
- Pages are made of components and carry no styling. A confirm dialog's button is our `Button`.
  Every dropdown is `Picker`; a list that can grow has search.
- Every action answers at once, every error is visible, and typed text is never lost.
- It works from 360 px wide, by keyboard, and in light and dark. Icons are lucide, never emoji.
- Text says what a thing does, in a short line. It never defends a design.
