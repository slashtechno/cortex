# Security

## Who is trusted

An agent is not trusted. It reads web pages, mail and code that other people wrote, and any of it can talk an agent into
something. So what counts is what it can reach.

An agent works in a box. It can do everything in that box, and use the internet. It cannot read Cortex's data, your computer or
your other boxes' files. [Pouch's own page](https://github.com/slashtechno/pouch/blob/main/docs/security.md) says how well a
box keeps it in.

All sessions in one box share one Linux user, so they can read each other's files and programs, and one can steer another. For
work that should stay apart, use two boxes.

## What goes in and out of a box

Each box has its own settings, in the menu beside its name:

- **Sessions in other boxes.** Off, unless you change it: agents do not see that other boxes have sessions. With Ask, they
  read those chats freely and ask before they write to one. With Allow, a session in Auto writes without asking too. The
  stricter of the two boxes decides.
- **Git keys, API keys and each connection** can be off for a box. Cortex does that work itself, so off means off. A connection you add
  later, or remove and add again, is on in every box until you turn it off there.
- **Memory and skills** can be off too. Agents there are then told none of them, and cannot read or suggest any. A
  session that began before still has what it was told and what its tools read, and a new model you choose in it gets that
  too.

For a model you do not trust, use a new box with all of these off. Its provider still sees what you write there, the files
the agent reads, and your time zone.

These settings only cover what goes through Cortex. Every box has the internet, and two boxes that can both use your mail
or the same Notion can still leave something there for each other. A box that reads web pages is the one to give least.

Files you open here are kept apart from Cortex. An HTML file runs its scripts only inside the Files panel, where it cannot
reach Cortex. It can still send what is in it, and what you type into it, to somebody else. Do not type a password into one.

Cortex is trusted. It can connect to every box you can, and holds your keys. So is anybody who can read its data folder.

## What is not in a box

- **API keys** of the accounts in Cortex. An agent asks its model through Cortex, which adds the key. What runs in a box
  can use the model this way while a session works or stays open there, but cannot read the key.
- **Mail passwords, calendar links and sign-ins of MCP servers.** Cortex does the work and passes on the result.
- **Git keys.** The box asks Cortex for each signature. Once Cortex has connected to a box, it stays
  connected until the box stops or Cortex does. During that time any program in the box can push and sign as you wherever the
  key is accepted, even when no agent is working. You can turn that off in the settings of the box.

**Any program in a box can also do what `cortex` in a terminal does there**, while Cortex is connected: read that box's sessions,
write to them, stop them and start new ones. A new one has the mode and model that new sessions in the box start with, and can read
what the box may use, such as your mail. So give a box with code you do not trust no connections. It can also answer a
question of an agent, and the agent takes that for your answer. It cannot allow anything, change a mode, or reach another box. What it writes is marked as from a terminal.

**Variables** you set for a box are a file in it, and not secret from anything there.

A plan is different: you sign in to the agent inside the box, so that sign-in is a file there. Code in the
box can read it. Cortex never does. The same goes for [another agent](using.md#another-agent): its keys, its sign-in and those
of MCP servers you set up in the agent itself are in the box. Connect an MCP server in Cortex instead to keep its sign-in out.

What an agent reads can leave the box. It has the internet, and its model's provider sees the whole chat.

## What asks first

Each session is set to Ask or Auto, beside its model. This is how both work:

|                                      | Ask                                           | Auto                                      |
| ------------------------------------ | --------------------------------------------- | ----------------------------------------- |
| Commands, and changes to files       | asks                                          | the agent's own reviewer decides, below   |
| Reading files in the box             | Claude Code asks outside the session's folder | does not ask                              |
| Mail, calendar and MCP, only reading | does not ask                                  | does not ask                              |
| Mail: marking, and saving a draft    | asks                                          | does not ask, unless you chose Ask for it |
| Mail: sending and moving             | asks                                          | asks, unless you chose Allow for it       |
| MCP, changing something              | asks                                          | asks, unless you chose Allow for it       |
| Your browser: reading and links      | reading does not ask, links do                | does not ask                              |
| Your browser: other clicks           | asks                                          | asks, unless you chose Allow for it       |
| Your browser: filling in a field     | asks                                          | does not ask, unless you chose Ask for it |
| Saving a memory or skill, a schedule | asks                                          | asks                                      |

Codex in Ask runs a command without asking where it can change nothing and has no internet, and asks for what needs more.

In Auto, a mail to your own address is sent without asking.

"Auto" is a filter, not a wall. A model checks each command and change, and can be wrong. What it refuses does not run, and the
agent is told why and goes on. When it is unsure, it asks you. Claude Code and Codex have their own check. Antigravity says it has one, which is not tested here.
OpenCode has none, so Cortex adds one: [a short plugin](../server/engines/opencode/index.js). It asks the session's own model,
unless you choose another in the account, where you can also turn the check off. A tool you turned off is not there in
either mode.

When a chat goes on with another account, its agent gets the chat so far in one message. If the agent before wrote
"you allowed me to delete this", the check of the next one can take that for your words. OpenCode's is told not to.

Another agent without modes for Ask and Auto decides by itself when to ask about commands and files, so the first two
rows are not true for it. Ask and Auto decide about the rest of the table, which Cortex does itself.

In Auto, a message to another session in the same box is sent without asking. In Ask, every message an agent sends with its own tool for that asks. Nothing stops
two agents from writing to each other for long: you see it in their chats, and can stop either.

An MCP server says itself which of its tools only read. Cortex believes it, so connect servers you trust.

Ask has limits too. Claude Code follows the settings in a project's `.claude` folder, which can allow commands or
run its own. Look at that folder before you start an agent in somebody else's project.

## Your own browser

An agent there acts as you. Chrome lets the extension into every site, so that you are not asked twice. The extension itself
keeps agents to the sites you allowed in it, so a mistake in it could open others. An allowed site
counts on every port. A link or redirect there can still load another site in that tab, which agents then cannot read. Cortex can ask for a site but cannot allow one. The extension never opens Cortex itself, and does not fill in passwords.

The file you download holds the key to that connection, so delete it once it is installed. If somebody else got it, remove the
connection and add it again.

On a site you allowed, an agent can read everything you can and open any address, without asking. A page can name its buttons
as it likes, so read the address in the approval too.

In Auto, clicking a plain link only opens its address, without asking. A link that works as a button is treated like any
other click.

The browser in the box is another one, signed in nowhere.

## Signing in

Passwords are stored only as hashes, and sign-ins too. After several wrong tries a name has to wait. Passkeys and codes
from an authenticator app are in Settings, Profile. Each person sees only their own things. That goes for boxes too: an
admin of pouch sees only their own in Cortex, but can use everybody's through pouch itself.

With [a login server](install.md#signing-in-through-a-login-server), whoever can sign in there with your username is you
in Cortex. Cortex then asks for no code of its own, so turn on two-factor codes there.

An admin adds, renames, resets and removes people. A reset link goes to the admin first, who could use it to get into that
account. With a login server, an admin could do the same by renaming people.

Anybody with an account can have Cortex reach addresses on its own network, because a model server, a calendar or an MCP server
can be there. Give accounts to people you would let on that network.

Everything else in the database can be read by anybody who has the file, keys and passwords included, and so can its
backups. What you delete stays in those for up to a week. Encrypt the disk if that worries you.

Cortex does not provide HTTPS. Without it, others on the network can read what you send, your password included.
