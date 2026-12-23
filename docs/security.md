# Security

Cortex runs commands a model chose, on content a model read. This page says what each boundary holds and where it stops.

## Containers and networks

| Container | Trusted | Holds | Networks |
|---|---|---|---|
| core | yes | the database, the vault, model and connection credentials, the browser, the built web app | `front`, `back` |
| box | no | the workspace; runs every command and job | `back`, `egress` |

Both run the same image, as `cortex core` and `cortex box`. The `tailscale` profile adds the sidecar, on `front` only.

- No container has the Docker socket.
- Core never mounts the workspace. Files reach it only through the box's API, and the box's answers are treated as untrusted data.
- The box holds the workspace and one token. It has open internet access through `egress`; what limits a hijacked command is that the box holds nothing else.
- `back` is internal. Core listens only on its `front` address, so the box cannot connect to it over `back`, and core refuses the box's address on every port.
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
| Reads files, notes and other tasks; searches or fetches from the web; looks at a page | runs | runs |
| Uses a connection tool marked read-only | runs | runs |
| Suggests a note, skill or schedule; sets a one-off follow-up; changes or deletes either of its own | runs | runs |
| Writes or edits a file | asks | runs |
| Messages another task; starts, stops or deletes an app | asks | runs |
| Saves a draft, puts a message in your own Inbox, marks mail read or starred | asks | runs |
| In your own browser, on an allowed site: types, chooses or follows a link | asks | runs |
| Runs a command | asks | runs if it only reads, else reviewer |
| Takes any other browser step that may change a site | asks | reviewer |
| Moves mail; uses a connection tool marked harmless but not read-only | asks | reviewer |
| Uses any other connection tool | asks | asks |
| Uses a site in your own browser for the first time | asks | asks |
| Sends mail; forgets a note; changes or deletes any other schedule | asks | asks |

**Strict is a guarantee:** nothing it asks about runs without a tap. **Auto is a filter** that saves taps on routine work. Use Strict where a wrong call would matter.

### Your rules and settings

- **Rules** (Settings, Permissions) are read before Auto decides: deny, then ask, then allow. Deny also holds in Strict. A command pattern matches the text of the command, so a deny on `curl*` does not stop a script that does the same: it guards against habit, not intent.
- **A connection tool's setting** (Settings, Connections) is Default, Allow, Ask or Deny. **Always allow** on a card sets it to Allow, for every task it is available to. Deny also holds in Strict.
- Neither can allow the last two rows of the table. Reads in the first row run before any rule is read.

### What Auto goes by

- **Commands.** One runs without review only when every part is on a short list of read-only commands. Expansion, substitution and redirection go to the reviewer, and so do tools such as `git` and `find`, which a config file in the workspace can make run programs.
- **Connection tools.** The marks (read-only, destructive, reaching outside its service) are the server's own claims. A tool with none counts as risky.
- **The reviewer.** The model chosen in Settings, Models answers five questions about the call: does it destroy things outside the task's folder, download and run code, send private data somewhere you did not name, spend money, or change something elsewhere that is hard to undo? Any likely yes asks.
  - It must be a model Ollama lists as a decision model, such as `tev1` or `clef`. A chat model's bare yes or no missed too many dangerous calls.
  - It sees the call, the folder and your last few messages. It never sees tool output, replies or variables' values, so those cannot talk it round.
  - With no reviewer, an error or a late answer, Auto asks.

The reviewer can be wrong in both directions. It judges the command it is shown, not what a script holds: Auto writes files without review, so `bash run.sh` is judged by that line alone.

### Suggestions

What a task saves for later does nothing until you keep or start it, in either mode, because text it read could have steered it. No task loads a suggested note or skill, and a suggested schedule is paused. The exception is a one-off follow-up in the task's own chat, which starts at once: whatever the woken run does goes through that chat's approvals.

### When nobody is watching

A schedule's run works in the schedule's own mode. What would ask is held, and the run goes on without it. The task lists the held calls as one checklist, linked from Home. Approve runs the ones you ticked, oldest first, and denies the rest. A message from you in that task drops its held calls. A hand-over or a site you have not allowed cannot be held, so it is refused and the run is told.

### Between tasks

- `message_task` sends to another of your tasks, which runs on it in its own mode and under its own rules. The message names the sending task and never counts as your words. In Auto, text injected into one task can therefore reach another.
- A child task works in its parent's folder and mode, and hears only from its parent. Its reviewer reads the parent's messages from you.
- Tasks that keep answering each other stop at `jobRunsInARow` (Settings, Limits).

## Untrusted text

- Core serves the web app with a Content-Security-Policy: scripts, styles, images, fonts and fetches come only from Cortex's own address (images also from `data:` and `blob:`, fonts from `data:`), and no other page may frame it.
- In replies and file previews, an image from another host is shown as a link with its full address, so rendering a reply sends nothing to that host.
- Workspace files are served as `text/plain` except images, video, audio and HTML asked for as a preview, each with `CSP: sandbox` and `nosniff`, so a file the agent wrote cannot run script on Cortex's origin. An HTML preview is an iframe with an empty `sandbox` attribute, which is why the app's policy has `frame-src 'self'`: its scripts, forms and top navigation stay blocked, and it may load only images and media from Cortex.
- Office files, PDFs and spreadsheets are read in the page by mammoth, pdf.js and read-excel-file; a Word document's HTML is passed through DOMPurify before it is shown.
- A page read by `web_fetch` and a mail read from its HTML are read as text without styles, so text the page hides from people reaches the model.
- Unicode tag characters, bidi controls and zero-width characters are removed from everything a model reads except the user's own messages.
- `search_tasks` and `read_task` only read, so they never ask, in either mode, and reach every project's tasks. What they return is a tool result like any other: an earlier task may quote a page or a mail, so it is untrusted text, and its invisible characters are removed. With `steps`, a read also returns the task's tool calls with their arguments and output as logged, including anything a command printed.
- With a search model set, every user message and final reply is sent to that model's provider to be embedded, and each search query too. A hosted provider receives the text of every task.
- Nothing is redacted, and any text a task reads can steer it.

## Vault and secrets

- Provider keys, connection credentials, environment variables, the two-factor secret, the push key and the search key are sealed with AES-256-GCM under a key derived with PBKDF2-SHA256 (600,000 rounds) from the secrets key: `CORTEX_SECRETS_KEY`, or `secrets-key` in the data volume, never both (`core/src/vault/index.ts`, `resolveKey`). Every sealed column is listed in `core/src/store/sealed.ts`, so a key change rewrites all of them in one transaction. Core refuses to start when no key it has opens the data, and writes no key then, so a wrong file never travels in backups. The app gate's key is derived from the same key.
- Provider keys and connection tokens stay in core and never reach the box.
- An environment variable (Settings, Permissions) is given to every command in the projects it is available in, and the agent is told its name. Assume the agent can read it: store only what it may know, with the least access that works.
- **Available in** keeps a variable out of other projects' commands. It is not a wall: all commands run as one user in one container, so any task can read the environment of a command or app while it runs, and whatever it wrote to a file.
- Nothing scrubs values from command output. A command that prints one puts it in the task's log and the model's context.
- Backups are not encrypted. They hold `secrets-key` when the key is in the data volume, which opens the sealed values too; with `CORTEX_SECRETS_KEY`, they hold no key. The variable sits on the same disk as the data, so a stolen disk is covered only by disk encryption.

## The browser

The `browser` tool runs a headless Chromium inside core, not the box, through agent-browser, so no command in the box can read a sign-in made in it or drive it around the gate. Core's own loopback and container network hold what no page may touch (the browsers' controls, the box daemon, a sign-in proxy's inside), so the browser is held at the network layer:

- Chromium starts with a proxy on core's loopback as its only way out, with loopback bypass, QUIC, WebRTC UDP outside the proxy and DNS prefetch turned off.
- The proxy resolves each host itself, refuses loopback, link-local, reserved and cloud metadata addresses and the networks core's container is on (IPv4-mapped and embedded IPv6 forms included), and connects to the address it checked, so a name cannot resolve differently between check and connect.
- That covers every request a page makes: navigations and redirects, images and scripts, `fetch()` from page code, frames, downloads, and WebSockets over `wss`. Plain `ws` through the proxy is refused.
- Only `http` and `https` pages open; `file:`, `chrome:` and `view-source:` are refused, and a page that lands on a refused address is left for a blank page before anything is read from it.
- `upload` copies a file from the task's folder through the box into a temporary folder in core, hands it to the file input and deletes it. `download` saves into a temporary folder in core, then into the task's folder under the server's name, never over an existing file, and deletes the temporary copy. Either refuses a file over `uploadMb` (Settings, Limits).
- Each task has its own session. It closes `browserIdleMinutes` (Settings, Limits) after the last step once nobody watches it, holds control or has a browser step waiting on the user. Nothing from it is kept after it closes.

### The live view

The live view (Browser in a task's menu or header) shows that session's page as it is drawn. Only a signed-in viewer reaches it, and only from Cortex's own origin, since a browser sends cookies with a WebSocket handshake from any page. A viewer watches until it takes control; then its clicks, keys and typed text reach the page with no approval, and the agent's next browser step waits until control is handed back, taken from another device, or the run is stopped. Closing the panel keeps control, so a reload or a trip to another app comes back holding it. After that, the agent must read the page again before it acts on an element. A `handover` step asks the user to take over (a captcha, a sign-in, a one-time code) and waits like an approval; a run nobody is watching is refused one.

What it does not stop:

- The local network is open: a task can open a router's or a NAS's page without asking, and a script on any page it opens can send requests there, as in a browser without local network protection. That holds in Strict too, where a command to the same address asks first. Put a password on what matters, or run Cortex on a network of its own.
- A public site can see the requests the browser makes, including anything the model typed into it.
- A sign-in the user makes in the live view lasts until the session closes, and the agent's later steps run signed in. Its clicks still go through the approval gate; what it reads does not.
- A page's text and screenshots reach the model, which can be steered by them like by any fetched page. Clicks, typed text, choices, key presses, dialog answers, scripts, uploads and downloads go through the approval gate.
- Scrolling, hovering and switching tabs run without asking, so a page's own script can react to them as it can to being opened.
- Chromium itself is a large attack surface in a trusted container. A browser exploit runs with core's access, which includes the database and the secrets key.

## Your own browser

The `user_browser` tool works in the browser the user is signed in to, through an extension they install and connect in Settings, Connections. It can be chosen only in projects that offer that connection.

**The user picks the browser, never the model.** A task works in the isolated browser unless the user sets it to one of theirs by name, in the task or in its schedule; it then has only that one. A model that could switch could be talked into it by a page. Core checks the choice at every call. Child tasks and schedules a task makes follow it, and removing a browser returns them to the isolated one.

**The browser keeps the boundary: allowed sites, in tabs of Cortex's group.** The extension checks both before every command. Core keeps no list and cannot allow a site, so a core that was taken over still gets only what the user allowed; an approval recorded in core would be one it could forge.

- **For now:** the user presses Allow, or adds a tab to the group by dragging it in or with Share this tab. It ends when every tab that used the site has left the group, or after a minute if none did.
- **Always:** the user presses Always beside the site. It ends when they remove the site.

Either covers every task set to that browser, since the extension knows tasks only by what core says. A run nobody is watching is refused any site not allowed yet. A site is one exact host over HTTPS: `mail.example.com` does not include `drive.example.com`.

### Tabs and sites

- Adding a tab gives its whole site, not one page: in that tab a task can go anywhere on the site as the user.
- Chrome puts a tab that a page opens in its opener's group. Only a tab that was elsewhere before counts as added by the user, so a page cannot share a site by opening it.
- A task can open tabs and close those it opened. One the user added is only given back.
- Taking a tab out of the group takes it from Cortex. Cortex sees no other tab of the user's.
- Chrome's own site permissions limit nothing here: the extension has access to every site, and its `debugger` permission would reach them regardless. The extension's check is the limit.
- The border, label and cursor drawn in a tab are only a display: the page can hide or imitate them. They have nothing to press, since a button there could be pressed by the task's own click or by the page.
- The extension checks the page's site before each command, so a page that moved is not acted on.
- The extension holds a page that tries to leave for a site that is not allowed, by a link, a redirect or a script, before the request is sent. A new tab on such a site is closed at once, but its first request may already have left.
- Frames from other sites load, since pages break without them. A task's steps leave out their text, but a screenshot shows them as the user would see them.
- Cortex's own address and apps, `localhost` and IP addresses never open there: signed in to Cortex, a task could approve its own requests.
- The tool has no `eval`, `upload` or `download`. The extension takes a short list of DevTools commands, which limits mistakes, not core: on an allowed site its scripts can read what the page's own can, sign-in tokens in local storage included.
- The pane in Cortex shows the page to anyone signed in to Cortex, and sends its pictures through core while it is open. It cannot click or type there, and pictures of a site that is not allowed are not sent.
- While a hand-over waits for the user, nothing is attached or held, so they can go to any site to sign in; the task still acts only on allowed ones.
- Chrome shows a bar while it is attached. Cancel on that bar, or Stop in the extension, turns Cortex off there, until the user presses Turn on in the extension: the extension ends the connection, and tasks wait as they do for a browser that is away. Tabs leave the group and stay open `browserIdleMinutes` after the last step, or at once when the task is deleted or set to another browser.

A card and the reviewer get the element's name from the page and its site, not the model's description of them.

### The connection

The extension's script in an open Cortex tab opens `/api/link` with the user's own sign-in, so a sign-in proxy and core's session and origin checks apply as to any request, and there is no other key to steal. Core ends it within half a minute of that device signing out, and it ends when the last Cortex tab closes. The extension works for the one address the user pressed Connect on, over HTTPS or on this computer. It may read every page, so it can see Cortex's connect page and ask by itself, but its script runs only in that Cortex's tabs. Any site can imitate that page, so nothing connects without the user's press in the popup, which names the address the browser shows.

What it does not stop:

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

A mail connection signs in over IMAP, and sends over SMTP, with one app password, sealed in the vault like any connection token. `send` sends a message, a reply (with `In-Reply-To` and `References`, so it stays in its thread) or a forward (the original text quoted, without attachments), and always asks: the card shows every recipient, Bcc included, the subject and the whole body. A reply or forward reads its original through the same allowlist check as `read`. `draft` saves to Drafts for the user to send, and `deliver_to_self` puts a message in the user's own Inbox.

**The allowlist is the boundary.** Each mail connection has a list of folders and a list of addresses, chosen in Settings, Connections. A message is visible when it is in a listed folder, or when it was addressed to a listed address. The mail adapter in core checks this on every call:

- `search` and `read` reach listed folders without asking the server about any other. A message id names its folder, so an id from another folder is refused unless the message itself was addressed to a listed address.
- `move` works only on visible messages and only into listed folders, and `flag` only on visible messages.
- `draft` and `deliver_to_self` only add a message. They do not make Drafts or the Inbox readable.
- Gmail labels are folders over IMAP. `[Gmail]/All Mail` and the like are outside the list unless chosen; **All mail** admits every message in the account and shows a warning.
- With both lists empty, nothing is read.

Addresses are patterns where `*` matches any run of characters, such as `you+cortex@gmail.com`, `*@duck.com` or one forwarding alias. They are compared with a plain scan, not a regular expression, because the text comes from headers anyone can write. A pattern that would match nearly every address is refused; All mail is the explicit choice for that.

- A message is admitted when its `Delivered-To`, `X-Original-To`, `To` or `Cc` names an allowed address; `From` is never matched. A sender can write any of these, but that only admits their own message, which they could send to the address anyway; the rules decide which of your mail Cortex reads, not who can reach it.
- In a folder that is not listed, `search` asks the server to narrow by recipient, then checks every result again before listing it. `read`, `move` and `flag` check the message again by its id.

The tool descriptions name the listed folders, but nothing a model sends can widen the list. What stays true inside it: a model that can read a folder reads every message in it, and mail is untrusted text, so a message can steer the task that reads it.

The IMAP and SMTP servers are reached at addresses that passed the address check (without TLS, only on the local network), with their certificates checked against their names. The SMTP server is `?smtp=host:port` on the connection's address, or the IMAP host with `smtp.` for `imap.`; port 465 uses TLS from the start, any other port must offer STARTTLS. `imap://` without TLS, and SMTP without TLS, are accepted only for the host allowed by "Allow local network address". Some providers refuse app passwords (Outlook.com may need Microsoft sign-in, which Cortex doesn't support yet); the form shows the server's own answer.

A calendar connection is a private `.ics` link. The link is a credential: it is sealed, and the row keeps only its host. It has one tool, `events`, which reads; nothing writes to a calendar.

## What Cortex does not defend against

- Someone with shell access to the host or the Docker daemon.
- A model provider reading what is sent to it.
- A command the user approved.
