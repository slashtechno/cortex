# Security

Cortex runs commands a model chose, on content a model read. This page says what each boundary holds and where it stops.

| Question | Short answer | More |
|---|---|---|
| What runs without asking? | Strict asks before every command and change. Auto asks about what looks risky, and can be wrong. | [Approvals](#approvals) |
| What can a command reach? | The workspace, the internet, your local network and its project's environment variables. | [Containers](#containers-and-networks) |
| Can the agent read my keys? | Not model keys or connection tokens. Environment variables, yes. | [Vault and secrets](#vault-and-secrets) |
| Can a web page or a mail steer the agent? | Yes. Approvals limit what it can then do. | [Untrusted text](#untrusted-text) |
| What can it do in my own browser? | Act as you on the sites you allow, and only there. | [Your own browser](#your-own-browser) |

## Containers and networks

| Container | Trusted | Holds | Networks |
|---|---|---|---|
| core | yes | the database, the vault, model and connection credentials, the browser, the built web app | `front`, `back` |
| box | no | the workspace; runs every command and job | `back`, `egress` |

The `tailscale` profile adds the sidecar, on `front` only.

- No container has the Docker socket.
- Core never mounts the workspace. Files reach it only through the box's API, and the box's answers are treated as untrusted data.
- The box holds the workspace and the token core reaches it with, and commands get their project's [environment variables](#vault-and-secrets). Its network is open through `egress`, so what limits a hijacked command is how little there is to take.
- `back` is internal. Core listens only on its `front` address, so the box cannot connect to it over `back`.
- Core is published on `127.0.0.1` unless `CORTEX_BIND` says otherwise.
- The box can still reach Cortex's published address as any client on the network can: through the host's address, or on Docker Desktop through `host.docker.internal`. It gets what such a client gets: the sign-in.

## Sign-in

**Password.** Generated on first start and stored as a hash. Its plaintext stays in `initial-password` in the data volume until the first sign-in, and never travels over HTTP.

**Lockout.** Attempts are checked one at a time, after a delay that grows, and an address is locked out after several failures. Failed passkeys count too. The address is the socket peer's or, from a peer `CORTEX_PROXY` names, the last `X-Forwarded-For` entry, since earlier ones are the client's own claim. Without `CORTEX_PROXY`, every client behind a proxy shares one lockout.

**Two-factor.** TOTP with single-use recovery codes. Funnel requires it, so Settings refuses to turn it off while Funnel is on; `cortex two-factor off` drops Funnel to Serve.

**Passkeys.** A passkey signs in alone, in place of the password and the code.

- Each sign-in needs the person to unlock it, and a signature counter that goes backwards is refused.
- Adding one needs the password, and a code when two-factor is on. Removing one needs the password.
- It works only at the address it was made on, over HTTPS or on `localhost`, and never on a bare IP address.
- Changing the password keeps passkeys; `cortex passkeys clear` removes them all.

**A sign-in proxy.** `CORTEX_PROXY_USER` signs in the user that proxy names in `Remote-User`, without the password.

- The header is believed only from a `CORTEX_SIGN_IN_PROXY` peer. A tunnel or the Tailscale sidecar passes on whatever a client sends, so it is never believed from those.
- The proxy must drop a client's own copy of the header, and a site that does not ask for the sign-in must not reach core with it.
- The proxy's cookie, if set for a parent domain, also reaches the app names, where a server in the box could read and replay it. Cortex strips only its own cookies, so the proxy must strip that one ([install](install.md#sign-in-through-the-proxy)).
- Adding a passkey and changing two-factor still need the password.

**The session cookie.** Over HTTPS it carries the `__Host-` prefix, so a page served from the box cannot set or shadow it.

## Apps and open ports

A port in the box opens only in a browser signed in to Cortex, under a hostname of its own. Only apps show an address, but core does not check that a port is an app's, because an app could pass on any other port in the box.

- **The ticket.** A page load without the app's cookie goes to Cortex, which checks the session and returns with a ticket that is bound to that app and device, short-lived and single-use. The app's name turns it into its own cookie, checked against the device on every request, so signing a device out closes its apps. Any other request without the cookie gets a 401.
- **Never by proxy header.** App names are wildcards, which a sign-in proxy rarely guards.
- **Kept apart.** An app's name leads only to the box, never to the API, and Cortex's cookies are removed on the way, WebSockets included. The API refuses a change whose `Origin` is not Cortex's own.
- **DNS rebinding.** Ports are served only under names that cannot be pointed elsewhere and back: `localhost`, sslip.io, and the site's own apps template. Any other name gets a 404.

What it does not stop:

- A page elsewhere can send a signed-in browser to an app with a link. An app that changes something on a GET needs its own check.
- Under `CORTEX_URL`, app pages are same-site with Cortex, so their requests to it carry the session cookie. They can change nothing and cannot read the answers.

## Approvals

Each task is in Strict or Auto mode, with a default per project.

| What a task does | Strict | Auto |
|---|---|---|
| Reads files, memories and other tasks; searches or fetches from the web; looks at a page | runs | runs |
| Uses a connection tool marked read-only | runs | runs |
| Suggests a memory, skill or schedule; sets a one-off follow-up; changes or deletes its own suggested schedule, or its own follow-up while that stays a one-off here without a source | runs | runs |
| Writes or edits a file | asks | runs |
| Messages another task; starts again or stops any app; deletes one it made | asks | runs |
| Saves a draft, puts a message in your own Inbox, marks mail read or starred | asks | runs |
| In your own browser, on an allowed site: types, chooses or follows a link | asks | runs |
| Runs a command, or starts a new app with one | asks | runs if it only reads, else reviewer |
| Takes any other browser step that may change a site | asks | reviewer |
| Moves mail; uses a connection tool marked harmless but not read-only | asks | reviewer |
| Forgets a memory; deletes an app another task made; changes, pauses, resumes, runs or deletes any other schedule | asks | reviewer |
| Sends mail; uses any other connection tool | asks | asks, unless you allow it |
| Uses a site in your own browser for the first time | asks | asks |

A file that `web_fetch` or a connection returns is saved under `.cortex/files/` in the task's folder without asking, in Strict too: it never replaces a file, and opening or running it goes through the rows above.

**Strict is a guarantee:** nothing it asks about runs without a tap. **Auto is a filter** that saves taps on routine work. Use Strict where a wrong call would matter.

### Your rules and settings

- **Rules** (Settings, Permissions) are read before Auto decides: deny, then ask, then allow. Ask and Deny also hold in Strict. A command pattern matches the text of the command, so a deny on `curl*` does not stop a script that does the same: it guards against habit, not intent.
- **A connection tool's setting** (Settings, Connections) is Default, Allow, Ask or Deny. **Always allow** on a card sets it to Allow, for every task it is available to. Ask and Deny also hold in Strict.
- Allowing a tool that asks by default, such as sending mail, takes a confirmation in the app, or an allow rule that covers it. A task that reads a malicious page or message could then use it without you.
- Nothing allows a first use of a site but you, in that browser. Reads in the first row run before any rule is read.

### What Auto goes by

- **Commands.** One runs without review only when every part is on a short list of read-only commands. Expansion, substitution and redirection go to the reviewer, and so do tools such as `git` and `find`, which a config file in the workspace can make run programs.
- **Connection tools.** The marks (read-only, destructive, reaching outside its service) are the server's own claims. A tool with none counts as risky.
- **The reviewer.** The model chosen in Settings, Models answers five questions about the call: does it destroy things outside the task's folder, download and run code, send private data somewhere you did not name, spend money, or change something elsewhere that is hard to undo? Any likely yes asks. For a memory or schedule you kept, it answers one question instead: did your own messages ask for this?
  - It must be a model Ollama lists as a decision model, such as `tev1` or `clef`. A chat model's bare yes or no missed too many dangerous calls.
  - It sees the call, the folder and your last few messages, and for a schedule being paused, resumed, run or deleted, what that schedule does. It never sees tool output, replies or variables' values, so those cannot talk it round.
  - With no reviewer, an error or a late answer, Auto asks.

The reviewer can be wrong in both directions. It judges the command it is shown, not what a script holds: Auto writes files without review, so `bash run.sh` is judged by that line alone.

### Suggestions

What a task saves for later does nothing until you keep or start it, in either mode, because text it read could have steered it. No task loads a suggested memory or skill, and a suggested schedule is paused. The exception is a one-off follow-up in the task's own chat that reads no source, which starts at once: whatever the woken run does goes through that chat's approvals.

In Auto, a task can also change, pause, resume or run a schedule you already started, or forget a memory, if the reviewer lets it. Injected text could use that to change what a later run does. An ask rule for `schedule_edit` or `forget` makes them ask.

### When nobody is watching

A schedule's run works in the mode of the task it continues, or, when each run starts a new task, in the mode set on the schedule. What would ask is held, and the run goes on without it. The task lists the held calls as one checklist, linked from Home. Approve runs the ones you ticked, oldest first, and denies the rest. A message from you in that task drops its held calls. A hand-over or a site you have not allowed cannot be held, so it is refused and the run is told.

### Between tasks

- `message_task` sends to another of your tasks. That task runs on it in its own mode and under its own rules. The message names its sender and never counts as your words. In Auto, text injected into one task can therefore reach another.
- A child task works in its parent's folder and mode, and hears only from its parent. Its reviewer reads the parent's messages from you.
- Tasks that keep answering each other stop at the number of messages set in Settings, Limits, until you write in one of them.

## Untrusted text

Any text a task reads can steer it, and nothing is redacted.

**What the model reads**

- `web_fetch` and HTML mail are read as text without styles, so text hidden from people reaches the model.
- Unicode tag characters, bidi controls and zero-width characters are removed from tool results and notices. Kept memories, skill descriptions, a connection's tool descriptions and what models write are sent as they are.
- `search_tasks` and `read_task` never ask and reach every project's tasks. An earlier task may quote a page or a mail, so what they return is untrusted too. With `steps`, it includes the output of commands.
- With a search model set, every user message, final reply and search query is sent to that model's provider.

**What the web app shows**

- Its Content-Security-Policy takes scripts, styles, images, fonts and fetches only from Cortex's own address (images also from `data:` and `blob:`, fonts from `data:`), and no other page may frame it.
- An image from another host is shown as a link with its full address, so showing a reply sends nothing to that host.
- Workspace files are served as `text/plain`, except images, video, audio and HTML previews, each with `CSP: sandbox` and `nosniff`. A file the agent wrote cannot run script on Cortex's origin.
- An HTML preview is a sandboxed iframe: no scripts, forms or top navigation, and images and media only from Cortex. A link to another site opens in a new tab when tapped, like one in a reply.
- Office files, PDFs and spreadsheets are read in the page by libraries, and a Word document's HTML goes through DOMPurify.

## Vault and secrets

**Keys and tokens** stay in core and never reach the box. Provider keys, connection credentials, environment variables, the two-factor secret, the push key and the search key are sealed in the database.

- They are sealed with AES-256-GCM, under a key derived from the secrets key (`core/src/vault/`). The app gate's key comes from it too.
- The secrets key is `CORTEX_SECRETS_KEY`, or `secrets-key` in the data volume ([operations](operations.md#secrets-key)).
- `core/src/store/sealed.ts` lists every sealed column, so a key change rewrites all of them in one transaction.
- When no key opens the data, core refuses to start and writes no new one, so a wrong key never travels in backups.
- Backups are not encrypted, and hold `secrets-key` when it is in the data volume. `CORTEX_SECRETS_KEY` sits on the same disk as the data, so only disk encryption covers a stolen disk.

**Environment variables** go to commands, so assume the agent can read them. Store only what it may know, with the least access that works.

- Every command in the projects a variable is **Available in** gets it, and the agent is told its name.
- Other projects' commands do not get it. This is not a wall: all commands run as one user in one container, so any task can read the environment of a command or app while it runs, and whatever it wrote to a file.
- A command that prints a value puts it in the task's log and the model's context.

## The browser

The `browser` tool runs a headless Chromium inside core, not the box, through agent-browser, so no command in the box can read a sign-in made in it or drive it around the gate. Core's own loopback and container network hold what no page may touch (the browsers' controls, the box daemon, a sign-in proxy's inside), so the browser is held at the network layer:

- Chromium starts with a proxy on core's loopback as its only way out, with loopback bypass, QUIC, WebRTC UDP outside the proxy and DNS prefetch turned off.
- The proxy resolves each host itself, refuses loopback, link-local, reserved and cloud metadata addresses and the networks core's container is on (IPv4-mapped and embedded IPv6 forms included), and connects to the address it checked, so a name cannot resolve differently between check and connect.
- That covers every request a page makes: navigations and redirects, images and scripts, `fetch()` from page code, frames, downloads, and WebSockets over `wss`. Plain `ws` through the proxy is refused.
- Only `http` and `https` pages open; `file:`, `chrome:` and `view-source:` are refused, and a page that lands on a refused address is left for a blank page before anything is read from it.
- `upload` copies a file from the task's folder through the box into a temporary folder in core, hands it to the file input and deletes it. `download` saves into a temporary folder in core, then into the task's folder under the server's name, never over an existing file, and deletes the temporary copy. Either refuses a file over the size in Settings, Limits.
- Each task has its own session. It closes after the idle time in Settings, Limits (Keep an unused browser open), unless someone watches it, holds control or has a browser step waiting on the user. Nothing from it is kept after it closes.

### The live view

**Browser** in a task's menu or header shows the page as it is drawn, to a signed-in viewer on Cortex's own origin.

- **Taking control:** the viewer's clicks, keys and text then reach the page with no approval, and the agent's next browser step waits. Closing the panel keeps control, so a reload comes back to it.
- **Giving it back:** control ends when it is handed back or taken from another device. Stopping a run ends it only if a step was waiting and the panel is closed. The agent must then read the page again before it acts.
- **A `handover` step** asks the user to take over, for a captcha, a sign-in or a one-time code. It waits like an approval, and is refused in a run nobody is watching.

### What the browser does not stop

- **The local network is open.** A task can open a router's page without asking, in Strict too, where a command to the same address asks first. A script on any page it opens can send requests there.
- **So is the computer Cortex runs on,** at `host.docker.internal`. On Docker Desktop that includes programs that listen only on `localhost`. Put a password on what matters, or run Cortex on a network of its own.
- A site sees the requests the browser makes, including anything the model typed into it.
- A sign-in made in the live view lasts until the session closes, and the agent's later steps run signed in. Its clicks still go through approvals; what it reads does not.
- Scrolling, hovering and switching tabs never ask, and a page's script can react to them.
- Chromium is a large attack surface in a trusted container. A browser exploit runs with core's access, which includes the database and the secrets key.

## Your own browser

The `user_browser` tool works in the browser the user is signed in to, through an extension they install and connect in Settings, Connections. It can be chosen only in projects that offer that connection.

**The user picks the browser, never the model.** A task works in the isolated browser unless the user sets it to one of theirs by name, in the task or in its schedule; it then has only that one. A model that could switch could be talked into it by a page. Core checks the choice at every call. Child tasks and schedules a task makes follow it, and removing a browser returns them to the isolated one.

**The browser keeps the boundary: allowed sites, in tabs of Cortex's group.** The extension checks both before every command. Core keeps no list and cannot allow a site, so a core that was taken over still gets only what the user allowed; an approval recorded in core would be one it could forge.

- **For now:** the user presses Allow, or adds a tab to the group by dragging it in or with Share this tab. It ends when every tab that used the site has left the group, or after a minute if none did.
- **Always:** the user presses Always beside the site. It ends when they remove the site.

Either covers every task set to that browser, since the extension knows tasks only by what core says. A run nobody is watching is refused any site not allowed yet. A site is one exact host over HTTPS: `mail.example.com` does not include `drive.example.com`.

### Tabs and sites

What a task can reach:

- Adding a tab gives its whole site, not one page: in that tab a task can go anywhere on the site as the user.
- Taking a tab out of the group takes it from Cortex, which sees no other tab.
- A task can open tabs and close those it opened. One the user added is only given back.
- Chrome puts a tab that a page opens in its opener's group. Only a tab that was elsewhere before counts as added by the user, so a page cannot share a site by opening it.
- Frames from other sites load, since pages break without them. A task's steps leave out their text, but a screenshot shows them.

What the extension refuses:

- It checks the page's site before each command, so a page that moved is not acted on. Chrome's own site permissions limit nothing here: `debugger` reaches every site regardless.
- It holds a page that tries to leave for a site that is not allowed before the request is sent. A new tab on such a site is closed at once, but its first request may already have left.
- The Cortex address it is connected to, `localhost` and IP addresses never open there: signed in to Cortex, a task could approve its own requests. Core refuses Cortex's other addresses and its apps, so a core that was taken over could open those.
- The tool has no `eval`, `upload` or `download`. The extension takes a short list of DevTools commands, which limits mistakes, not core: on an allowed site its scripts can read what the page's own can, sign-in tokens in local storage included.

What the user sees:

- The border, label and cursor are only a display, which the page can hide or imitate. They have nothing to press, since the task's own click or the page could press a button there.
- An approval card and the reviewer get an element's name from the page. Where the page has no name for it, the card shows the model's own target.
- The pane in Cortex only watches. Its pictures go through core while it is open, and stop while the tab is on a site that is not allowed. Frames from other sites do show.
- While a hand-over waits, nothing is attached or held, so the user can go to any site to sign in.
- Stop in the extension, or Cancel on Chrome's bar, ends the connection until the user presses Turn on. A task with a page there waits; another is told the browser is offline.
- Tabs leave the group and stay open after the same idle time, or at once when the task is deleted or set to another browser.

### The connection

The extension's script in an open Cortex tab opens `/api/link` with the user's own sign-in. A sign-in proxy and core's session and origin checks apply as to any request, and there is no other key to steal.

- **It ends** within half a minute of that device signing out, and when the last Cortex tab closes.
- **One address:** the extension works for the one the user pressed Connect on, over HTTPS or on this computer, and its script runs only in that Cortex's tabs.
- **Connecting takes a press.** The extension can read every page, so it notices Cortex's connect page and asks by itself. Any site can imitate that page, so the popup names the address the browser shows and nothing connects without the user.

### What your own browser does not stop

- A core that was taken over can click inside any frame an allowed page holds, and read a frame from a sibling host (`drive.example.com` inside `mail.example.com`), which shares the page's process. Sites that refuse to be framed are out of its reach.
- The extension comes from core, so a core that was taken over could offer a changed one. It does nothing until the user installs it.
- The task reads everything the user can see on an allowed site, and that text goes to the model's provider.
- What a task has read can leave it: in an address it opens, a search, a command or a form. Nothing tracks this, since a check on some of these ways would only look like a guarantee. Allow a site only if its contents may be in the task.
- A page can mislead the model. On an allowed site it could then type, or follow a link that changes something, without a prompt. The page decides what counts as a link and what its controls are called.
- Typing alone can save or send something on a site that does so without a button.
- A site can load others by itself, in frames, images and scripts, as it does for the user.
- The tool tells the model to hand passwords, codes and payments to the user. Nothing enforces it.
- The extension trusts whatever answers at that address. On `localhost`, another program that takes Cortex's port while it is stopped could use the allowed sites.
- Anything holding a Cortex session can pose as the browser and show a task false pages. It could already do whatever the user can in Cortex.

## Fetches and connections

`web_fetch`, `web_search` and connection URLs go through the same proxy, checked again on every redirect, with credentials dropped across origins. Where the environment sets a proxy for the scheme (`HTTP_PROXY`, `HTTPS_PROXY` or `ALL_PROXY`, not SOCKS), public addresses go out through that one instead, and it or a host in `NO_PROXY` is looked up a second time after the check: a network that allows only its own proxy would otherwise block them.

## Connection sign-in

An MCP connection sends the headers the user added, if any, with every request to that server. Cortex asks the server for its tools, and signs in with OAuth if the server refuses. A header named Authorization takes the place of that sign-in.

- **Where:** Cortex finds the sign-in server from the server's refusal or its well-known address, and asks for tokens meant for that server only (`resource`).
- **As whom:** OAuth registers Cortex with the server when the server allows it. A server that does not (GitHub's) needs the Client ID of an OAuth app, with an optional secret, sealed like any credential.
- **Through the browser:** the callback URL holds the connection's id, because with one shared address a malicious server could receive a code meant for another.
- **By code:** with an entered client, the row shows a code to type at the provider's page when the server offers one, while core asks for the tokens at the pace the server sets, so no callback address is needed. A client the provider does not let sign in by code goes through the browser. A restart during that wait leaves the code with "Start again".
- **After:** refresh tokens are stored and used, one refresh at a time for a server, since many cancel a token used twice.
- **Sign out:** core deletes the tokens and keeps the client ID and tool settings. It does not revoke them at the provider, where the user can remove Cortex.

## Mail and calendar

A mail connection reads over IMAP and sends over SMTP with one app password, sealed like any connection token.

**The allowlist is the boundary.** Each connection has a list of folders and a list of addresses. A message is visible when it is in a listed folder or was addressed to a listed address. The mail adapter in core checks this on every call, and nothing a model sends can widen it. With both lists empty, nothing is read.

| Tool | Limits |
|---|---|
| `search`, `read` | Visible messages only. An id names its folder, so an id from another folder is checked again. |
| `move`, `flag` | Visible messages only, and `move` only into listed folders. If one message is not visible, none is changed. |
| `draft`, `deliver_to_self` | Add a message to Drafts or the user's own Inbox. Neither makes that folder readable. |
| `send` | Asks, unless you allow it for Auto. The card shows every recipient, Bcc included, the subject, the path of each attached file and the whole body. A file is read when the message goes out, so a change made while the card waits is sent. A reply or forward reads its original as `read` does. |

- **Formatting:** a body the agent writes is Markdown, sent as plain text and as HTML with only basic tags. An image becomes a link, because a mail app that loads pictures would send out whatever the address holds without a tap. The card shows the Markdown, so a link's real address is visible. A forwarded original is quoted as text.
- **Folders:** Gmail labels are folders over IMAP. `[Gmail]/All Mail` is outside the list unless chosen. **All mail** admits every message and shows a warning.
- **Addresses:** `*` matches any run of characters, as in `*@example.com`. They are compared with a plain scan, not a regular expression, because the text comes from headers anyone can write. A pattern that matches nearly every address is refused.
- **Which headers count:** `Delivered-To`, `X-Original-To`, `To` and `Cc`, never `From`. A sender can write any of these, but that only admits their own message.
- **Servers** are reached at checked addresses, with their certificates checked against their names. TLS is required except for an `imap://` server on the local network. The sending server is the IMAP host with `smtp.` for `imap.`, or `?smtp=host:port` on the connection's address. Port 465 uses TLS from the start; any other must offer STARTTLS.
- Some providers refuse app passwords. The form shows the server's own answer.

Inside the list, a model reads every message, and a message can steer the task that reads it.

A calendar connection is a private `.ics` link with one tool, `events`, which only reads. The link is a credential, so it is sealed and the row shows only its host.

## What Cortex does not defend against

- Someone with shell access to the host or the Docker daemon.
- A model provider reading what is sent to it.
- A command the user approved.
