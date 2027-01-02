# Using Cortex

Write what should be done on Home, choose a box and a model, and send it. That starts a session: a chat with an agent that
works in a folder of that box, `~/work` unless you choose "Work in another folder" under the + button.

You can close the page. Home shows which sessions need you and which have a new result.

## Accounts and models

An account is where models come from: a plan, an API key, or a server of your own. Add one in Settings, Accounts.

With a Claude, ChatGPT or Google plan you sign in once in each box. Choose "Set up" in the list of models, or under Accounts
on the page of the box. Press Enter in the terminal that opens, and follow what it shows. An API key stays in Cortex and
works in every box where its settings leave it on.

Each account runs in an agent made for it:

| Account                                    | Agent       |
| ------------------------------------------ | ----------- |
| A Claude plan, or a key from Anthropic     | Claude Code |
| A ChatGPT plan                             | Codex       |
| A Google plan                              | Antigravity |
| Any other API key, or a server of your own | OpenCode    |

You can add several accounts of one kind, such as a plan for work and one of your own, and switch between them beside the
model. Each has its own sign-in. Antigravity is the exception: it has one sign-in in each box, and is not tested with Cortex yet.

Before you let schedules use a plan, look up what its terms say about that. OpenAI recommends an API key for
automatic work, and Google's terms do not mention it.

Running `claude`, `codex` or `opencode` yourself in a box is separate: it has its own sign-in, settings and chats, which Cortex
does not touch. To use a session of Cortex there, see [the terminal](#the-terminal-files-and-apps).

For Ollama on the machine that runs Cortex, choose Ollama. The address is filled in. On Linux, Ollama has to listen on
more than `localhost`: set `OLLAMA_HOST=0.0.0.0`, and keep port 11434 closed to the outside. Agents send long
instructions, so give the model a context of at least 32,000 tokens (`OLLAMA_CONTEXT_LENGTH=32768`). Any other server that
works like OpenAI's is "Another server".

You can change the model in the middle of a session. If the new one is from another account, its agent gets the chat so far as
text with your next message, and so does the company behind it. What commands printed is left out, as it can be too long. What new sessions start with is in Settings, Defaults.

Once an agent has started, its chat also shows what that agent reports, if it does:

- **Effort**, beside the model, is how hard the model thinks. The choices are the agent's own. A new session starts with what is usual for the agent.
- **Context**, above the field for messages, is how much the agent keeps in mind and what fits, in tokens. Some agents add the cost. It can
  be wrong, and Cortex does nothing with it.

## In a chat

- **Questions.** An agent can ask you something, with answers to choose from. It waits until you answer or skip.
- **`/`** lists the agent's own commands.
- **`@`** and part of a name finds a file in the session's folder and puts its path in your message. What git ignores is not listed.
- **Cmd+K**, or Ctrl+K, finds a session by words in its title or chat, from any page.

## Another agent

You can use any agent that speaks the [Agent Client Protocol](https://agentclientprotocol.com) (ACP), a common language
between agents and the programs that show them. The site has [a list of
agents](https://agentclientprotocol.com/get-started/agents).

In Settings, Accounts, Add, look under "Another agent". OpenCode is there with a sign-in of its own, also for its free
models. For others choose "Another agent" and fill in the fields:

- **Start**, such as `fx acp` or `gemini --acp`. It has to start the agent with ACP, and not with its usual screen.
- **Install**, such as `mise use -g <name>`. Boxes have [mise](https://mise.jdx.dev), and `mise registry` lists what it knows.
- **Sign in** and **Sign out**, such as `<agent> login` and `<agent> logout`. Leave them empty if the agent needs none.
- **Its modes for Ask and Auto**, if it has modes for that. Without them, the agent decides when to ask about commands and
  files, and you choose among its own modes beside the model. Everything Cortex does still follows Ask or Auto.

In these fields, `$CORTEX_ACCOUNT` is a folder for this account alone. If the agent can keep its files there, give it that,
as [the entry of ChatGPT](../server/accounts/kinds.ts) does with `CODEX_HOME`. Otherwise it uses the settings and sign-in it has in the box.

Then choose "Set up" in the list of models, once for each box that should have it. If a model is free, look up whether it
is trained on what you send. [Security](security.md) says how to set up a box for a model you do not trust.

An agent has to be able to go on with a chat after it was closed, and to use MCP servers over HTTP. Cortex tells you if it cannot. Claude
Code, Codex and OpenCode are tested.

## What differs between agents

- **After its reply**, Claude Code and Codex say what they still run, such as a long test, and stay until it is done. Others
  cannot say that, so they stay open for an hour after their last word. Change that time in the settings of the box, or
  close one earlier in its chat. Restarting Cortex ends what runs in the background.
- **Writing while it works**: if the agent can take a message then, it gets yours right away. If not, it gets it after its reply.
- **Titles**: Codex gives its chats none, so they are called by their first words.
- **Going back** to an earlier message: Claude Code goes back to that exact point. Others get the chat up to there as text.

Type `/` in a chat for what its agent can do by name, such as `/compact` to make room in a long chat.

## Pushing and signing with Git

Agents push over SSH with a key that stays in Cortex. It works with GitHub, GitLab, Gitea, or any other server.

1. In Settings, Git, choose "Add a key" under "Push key". Let Cortex create one, or paste your own private key: ed25519 or RSA.
2. Copy the public part it shows, and add it to your account on the Git server as an SSH key.
3. Use an SSH address for the repository. If you cloned it over HTTPS, change the address with:

   ```sh
   git remote set-url origin git@gitea.example.com:robin/site.git
   ```

Now ask an agent to push. The box has to be able to reach the server, so check that first if it is on your home network.

To sign every commit, choose "With the push key" under "Sign commits", press Save, and add the same public key to the Git
server once more, as a signing key. To sign with a key you already have, choose "With another key" and paste an SSH or GPG
key. The form says how to export a GPG key.

Name and Email go on the commits once you have added a key. Use an email your Git server knows, or it will not show them
as verified.

This works for agents and for terminals you open in Cortex, in every box. To keep your keys from one box, turn off "Git keys" in
that box's settings. A shell you open with `pouch ssh` is not set up to use them.

## Mail, calendars and other services

Add them in Settings, Connections.

- **Mail** works with Gmail, iCloud, Fastmail and anything else with IMAP. It needs an app password, and the form says where to
  create one. Agents see only the inbox until you choose more under "Folders agents may use".
- **A calendar** is a private link ending in `.ics`. Agents can read it, not change it.
- **Notion, Linear, Todoist, GitHub and Exa** are in the list. For the rest choose "Other MCP server" and enter its address.
  The server's own sign-in page opens if it has one. If Cortex cannot register itself there, create an app at the
  service and enter its client ID.
- **Web search** is part of Claude Code, and of an Ollama Cloud account. For other accounts, add Exa.

Open a connection to set each of its tools to Off, Ask or Allow. "Always allow, in every box", under an approval in a chat,
sets that tool to Allow. A session in Ask asks anyway.

An agent does not stop while it waits for an approval of this kind. Cortex does the thing once you allow it, even days later, and
tells the session. If it is out of date before you answer, the agent can withdraw it.

## Your own browser

An agent has a browser in its box, signed in nowhere. To let it use a site as you, add "Your own browser" in Settings,
Connections, and follow the steps to install the extension. It needs Chrome, Edge, Brave or a similar browser on a
computer, and works while that browser is open.

Then ask an agent for something on a site. If you have not allowed the site yet, an approval appears in the chat. Allow it in
that browser, with the Cortex button, which shows a number while a site waits. The button is behind the puzzle piece until you
pin it. You can also allow the site you are on before anyone asks: click the button there, then "Allow" or "Always".

What agents open goes into a tab group called Cortex. If you click "Allow" for the site you are on, that tab goes there too.
Agents can close any tab in the group, and no others. The edge
of a page glows while an agent reads or uses it. Once that group or the browser is closed, they can no longer
use the sites you allowed, except those where you clicked "Always". The Cortex button also lists the sites agents can use, and
removes them. Agents do not fill in passwords: sign in yourself.

If something in it stops working after an update of Cortex, remove the extension and follow the steps again.

## Schedules, memories and skills

A schedule sends a message for you: once, on certain days, or by a cron line. Create one in Schedules, with "Run on a
schedule" under the + button of a chat, or by asking an agent. It goes on in one session, or starts a new one each time.
If Cortex was off at the time, the message is sent once when it is back. If the last one is not finished, or waits for
you, the next one waits too. Something left running in the background does not count.
Times are in the time zone of your profile, and move along when you change it.

In Settings, Memory and skills, you write what agents in every box should know:

- **A memory** goes to every session whole, such as the language you want answers in.
- **A skill** says how to do something, such as your invoices. Agents see its title, and read it when a task needs it. Some
  come with Cortex, such as how apps and pages should look, and you can turn those off.

What is only about one project belongs in an `AGENTS.md` in its folder. A change to a memory reaches a session with your next
message. Agents' own memories are off in Cortex, so that what is remembered is in one place, for all of them. A box can have all of this off, in its settings.

A skill you write here is only text, and every agent in every box can read it. For one with scripts or other files, or one
from elsewhere, put its folder in `~/.agents/skills` of a box, or run `npx skills add <owner>/<repo> -g` in a terminal
there. Every agent then has it in every session of that box. Read it first: it can let Claude Code do things
without asking, also in Ask. To turn it off, delete the folder.

Agents can suggest schedules, memories and skills. Nothing is saved until you allow it.

## Changing your mind

Write while the agent works, and it gets the message [as soon as it can take one](#what-differs-between-agents). Stop ends its work.

"Edit" under an earlier message goes back to it: everything after it leaves the chat. Tick "Also undo file changes made
since" to put the session's folder back as it was. That also undoes changes by you or another session, and deletes files
created since. What a `.gitignore` lists stays as it is, and so do folders such as `node_modules`.

## Variables

"Variables" in the menu of a box sets environment variables there, such as the address of a test database. They are
`/etc/environment` in the box. Every agent and program in it can read them, so leave out what an agent must not have. A value cannot have
`#` or `\`, which programs there read in different ways.

## The terminal, files and apps

The button at the top right of a chat shows what changed, the box's browser, its files, a terminal and its apps.

Terminals there end when you leave the page.

Sessions also work in any terminal of their box, such as one from `pouch ssh`. `cortex` lists the sessions of that box and starts
new ones, and `cortex <id>`, which is "Copy terminal command" in a session's menu, opens one. It shows the same chat as the
page, live, so you can write in either. Any program in the box can write there too, so Auto in OpenCode does not take what you write
in a terminal as permission, and can still ask. You can answer an agent's questions there too, but allow or refuse only on the page. Esc stops the agent, and Ctrl+C leaves the
chat while the agent goes on.

Files shows text, pictures, PDF, Word, PowerPoint and HTML files. Word and PowerPoint can look a little different there.
An HTML file is shown by itself, without other files or anything from the internet. Its scripts run only if you open
Cortex over HTTPS or on `localhost`. For a page that needs more, let the agent serve it, and open it under Apps.

A web app that runs in the box is listed under Apps. "Give it an address" lets you open it from elsewhere. Only you
and the admins of the pouch server can, until you turn on "Anyone with the address can open it".

## A box's settings

They are in the menu of the box, on the Boxes page. There you choose what new sessions in it start with, whether its
agents can use your Git keys, your memory and skills, each connection and each API key, and whether they can read and write to sessions
in other boxes.

Deleting a box here also deletes its chats, schedules and settings. If you delete one in pouch itself, they stay until you
delete it here too. A new box never gets what belonged to an earlier one of the same name: those chats are kept apart as
"(replaced)".

"Move to another box", in the menu of a session, takes its chat and schedules there. The agent goes on from the text of
the chat. Files do not move, and you cannot undo changes from before. From then on the settings of the new box decide what
the agent can use, and other agents in that box can read the chat.

To rename a box, stop its agents, copy it with `pouch cp old new`, choose "Move sessions to another box" in the menu of the
old one, and delete that. Set up the new box as the old one was: its settings in Cortex are not copied.

"Remove Cortex from it", in the same menu, ends its sessions, moves them to the archive, pauses its schedules, and deletes
what Cortex installed, with its sign-ins and the copies for undoing. Your files stay, and so does an agent
that keeps its files elsewhere, such as Antigravity, with its sign-in, and Chromium if an agent used the box's browser.
