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

- The password is generated on first start and stored as a hash. Its plaintext is in `initial-password` in the data volume until the first sign-in, and never travels over HTTP.
- Sign-in attempts are checked one at a time after a delay that grows with recent attempts, an address is locked out after five failures, and more than five waiting attempts answer 429. The address is the socket peer's, or, from the peers `CORTEX_PROXY` names, the last `X-Forwarded-For` entry, the one the proxy added; earlier entries are the client's own claim and are ignored. Without `CORTEX_PROXY`, every client behind a proxy shares its address and its lockout.
- `CORTEX_PROXY_USER` signs in a browser that the sign-in proxy sends with that user in `Remote-User`: a device session opens without the password. The header is believed only from a `CORTEX_SIGN_IN_PROXY` peer on core's main listener, never from a `CORTEX_PROXY` peer (a tunnel passes on whatever a client sends) or the Tailscale sidecar, so Funnel traffic cannot claim it. A session from that proxy is refused while it names another user. The proxy must drop a client's own copy of the header: Caddy's `forward_auth` does so for each header in `copy_headers` (checked in 2.11.7); a site that does not ask the sign-in must not reach core with that header. A sign-in proxy's cookie set for a parent domain reaches the app names too, where any server in the box reads it and could replay it to every name behind that sign-in; Cortex strips only its own cookies, so the proxy's apps site must strip that one. Flows that need the password (adding a passkey, two-factor) still need it, and the generated password stays printable until it is used.
- Two-factor sign-in uses TOTP with 8 single-use recovery codes. Funnel requires it. `cortex two-factor off` on the server turns it off and drops Funnel to Serve.
- A passkey signs in alone, in place of the password and the code. A sign-in proves the browser holds a passkey added in Settings, Account and that the person unlocked it (user verification is required). Adding one needs the password, and a code when two-factor is on; removing one needs the password. Failed passkey sign-ins count toward the same lockout, and a signature counter that goes backwards is refused. Funnel still requires two-factor.
- A passkey is bound to the address it was made on: its RP ID is the hostname the browser used, as checked by the API's host check, over `CORTEX_URL`'s protocol under its name and HTTPS on the Tailscale listener. One made on `localhost` does not work on the tailnet name. Passkeys need HTTPS or `localhost`, and a name rather than an IP address. Changing the password keeps them; `cortex passkeys clear` removes them all.
- Apps and open ports open only in a browser signed in to Cortex; a proxy's user header never opens one, as app names are wildcards a sign-in proxy rarely guards. Each is a hostname of its own, on another site than Cortex wherever Cortex is opened by `localhost`, an address or its tailnet name. A page load without the app's cookie goes to Cortex (`/api/auth/app`), which checks the session and that the name is one of its own apps, then returns with a ticket: bound to the app's name and the device, valid 30 seconds and once. The app's name turns it into its own HttpOnly cookie (`__Host-cortex_app` over HTTPS), keyed from the vault key and checked against the device on every request, so signing a device out closes its apps. Any other request without it (a fetch, a WebSocket, a webhook) gets a 401.
- A web page on another site can still send a signed-in browser to an app with a link or a form that navigates, which carries the app's `SameSite=Lax` cookie on a GET. An app that changes something on a GET needs its own check.
- No other site can read what they answer. Core serves a port only under a name that cannot be pointed elsewhere and back: `localhost`, an sslip.io name (it resolves to the address written in it), or a site's apps template (`p<port>` under a `CORTEX_URL` name, or `CORTEX_APPS_URL`). A foreign name resolved to Cortex's address (DNS rebinding) gets a 404.
- Core sends any port number but the box daemon's to the box; it does not check that a task opened it.
- Core sends such a hostname only to the box, never to its API, and takes Cortex's session and app cookies off the request, WebSocket upgrades included, so app code never holds either. The API refuses a request that names one, and refuses a state-changing request whose `Origin` is not Cortex's own.
- Under `CORTEX_URL`, pages served from the box are same-site with Cortex: their requests to it carry the session cookie. The `Origin` check still refuses the ones that change anything, and they cannot read answers.
- On Tailscale, ports are on sslip.io names for the sidecar's tailnet address, port 8791, a plain HTTP port forwarded to core's main listener, which also serves Cortex at the bare tailnet address over plain HTTP inside the tailnet's tunnel. It stays on the tailnet when Funnel is on.
- Over HTTPS the session cookie is `__Host-cortex_session`, which a browser accepts only from Cortex's own host, so a page served from the box cannot set or shadow it. Over plain HTTP it is `cortex_session`.

## Approvals

Each task is in Strict or Auto mode, set per task with a per-project default.

**Strict** asks before every command, file change, connection write, message to another task, change to an app and browser step that may change a site: a click, typed text, a choice in a list, a checkbox, a key press, an answer to a dialog, a script, an upload or a download. Reads through a connection run, and so do browser steps that only look: opening or reading a page, scrolling, hovering, waiting for text, listing or switching tabs, going back and a screenshot. This is a guarantee: nothing in those groups runs without a tap.

**Auto** decides in layers, and anything that fails asks:

1. User rules: deny, then ask, then allow. Deny rules and a connection tool's deny setting also hold in Strict. A command pattern is taken only on a rule for `bash`, the one tool whose calls carry a command. It matches the text of the command, so a deny on `curl*` does not stop a script that does the same: it guards against habit, not intent. Tools with no gate (`read`, `web_search`, `search_tasks`, `read_task`, `memory_search`, `agent`) run before any rule is read.
2. The command reader: a command runs without review only when every part is on a short list of read-only commands and options. It gives up on expansion, substitution and redirection, and sends `git`, `find`, `sed` and similar to review, since a config file in the workspace can make them run programs. A command given secrets always goes to review.
3. Connection tools: a tool that declares it only reads runs; one its server marks as destructive or as reaching outside its own service, or does not mark at all, asks without review. The marks are the server's own claims. Always allow on the card sets that tool to Allow in Settings, Connections, for every task the connection is offered to; Strict still asks.
4. In the user's own browser, on a site they allowed, a step that types, chooses or follows a link runs ([below](#your-own-browser)).
5. The reviewer: the model chosen in Settings, Models answers five yes/no questions about the call: destructive outside the working folder, downloads and runs code, sends private data, spends money, hard-to-undo change elsewhere. It must be a model an Ollama server, local or Ollama Cloud, lists as a decision model (`tev1`, `clef`): it answers through Ollama's decision endpoint with a probability per question, and a question over 50% asks. A chosen model listed without the decision capability, or on an OpenAI-compatible server, is never asked and every call asks; a chat model's bare yes or no missed a third of dangerous calls on small local models. It sees the tool, the command or arguments, secret names, the folder and the user's last 3 messages in the task, each cut at 300 characters (a child task reads its parent's). Each piece sits between delimiter lines that are new for every call. It never sees tool output, assistant text or secret values. One question asks whether the call sends mail, files, notes or credentials to a recipient, site or shared place the user's messages did not name. No reviewer chosen, an error, or no answer in `reviewerSeconds` (Settings, Limits; 20 recommended) asks. A call is never clipped to fit: Ollama's decision endpoint refuses input past the model's window, and a refusal asks.

Auto is a filter that saves taps on routine work, not a boundary. The reviewer is a model and can be wrong in both directions: on the measured fixture it flagged 22 of 22 harmful calls and asked about 2 of 27 routine ones. It judges the command it is shown, not what a script holds: Auto writes files without review, so `bash run.sh` is judged by that line alone. Use Strict where a wrong call would matter.

Notes, skills and schedules the agent writes are suggestions, in both modes and in unattended runs: a note is saved but no task loads it or finds it with `memory_search`, a skill is a row outside the box, which no task lists or reads, and a schedule is created paused, until the user keeps or starts it under Settings, Memory, Settings, Skills or Scheduled (Home's Needs you counts them). Any content a task read can steer what it suggests, so nothing it suggests acts before that tap; a rule that denies or asks for the tool still holds. The exception is a one-off follow-up in the agent's own task, also one set by a run a follow-up woke: it starts at once, since everything the woken run does goes through that task's gate, and it shows under Scheduled with Cancel. A schedule's runs work in its own approval mode, the creating task's unless the user changes it. Starting, stopping or deleting an app by name (`job` with `app`) may reach any task's app: Strict asks and Auto runs it, since deleting keeps the files and the command can run again; a task stops its own jobs by id without asking. Forgetting a note and sending mail always ask, in both modes: allow rules, a connection tool set to Allow and the reviewer never let them run, and Settings, Connections does not offer Allow for `send`. The user's own changes in Settings need no approval. Unattended runs (a schedule's runs) hold what would ask: the run goes on without it, and its task lists the held calls as one checklist that Home's Needs you links to. Approve runs the ticked calls the user saw, oldest first, each claimed in turn, and denies the rest; a call held after the list was shown is not part of it. A message from the user in that task expires its held calls, so the next answer starts from a fresh set.

A task can send another of the user's tasks a message with `message_task`. Strict asks before each one; Auto sends it, and deny and ask rules on `message_task` hold. It arrives as a notice that names the sending task, never as the user's words, so the receiver's reviewer does not count it among the user's messages. The receiver runs on it in its own mode, with its own rules. In Auto, text injected into one task (a page, a mail) can therefore lead another task to make changes nobody reviewed beyond what the receiver's rules and reviewer allow. A sender reaches each task once per user message, and runs started by messages, jobs and child tasks count toward `jobRunsInARow` (Settings, Limits). A child task hears only from its parent: `agent` starts it or, given its id, sends it its next instructions, ungated like a start since the child works in the same folder and mode; it never counts as the user's words, so the child's reviewer reads the parent's user messages. A parent and child that keep answering each other stop at `jobRunsInARow`.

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

- Provider keys, connection credentials, shell secrets, the two-factor secret, the push key and the search key are sealed with AES-256-GCM under a key derived with PBKDF2-SHA256 (600,000 rounds) from the secrets key: `CORTEX_SECRETS_KEY`, or `secrets-key` in the data volume, never both (`core/src/vault/index.ts`, `resolveKey`). Every sealed column is listed in `core/src/store/sealed.ts`, so a key change rewrites all of them in one transaction. Core refuses to start when no key it has opens the data, and writes no key then, so a wrong file never travels in backups. The app gate's key is derived from the same key.
- Provider keys and connection tokens stay in core and never reach the box.
- A secret on the Secrets page is given to a command when the `bash` call names it, and that is recorded. Treat it as known to every task from then on: all commands run as one user in one container, so any of them can read a running command's environment, a job's output or a file it wrote, and none of that is recorded. Store tokens with the least access that works.
- Nothing scrubs secrets from command output. A command that prints a secret puts it in the task's log and the model's context.
- Backups are not encrypted. They hold `secrets-key` when the key is in the data volume, which opens the sealed values too; with `CORTEX_SECRETS_KEY`, they hold no key. The variable sits on the same disk as the data, so a stolen disk is covered only by disk encryption.

## The browser

The `browser` tool runs a headless Chromium inside core, not the box, through agent-browser, so no command in the box can read a sign-in made in it or drive it around the gate. Core is trusted and can reach the box, a local Ollama, its own loopback and anything on the host's networks, so the browser is held at the network layer:

- Chromium starts with a proxy on core's loopback as its only way out, with loopback bypass, QUIC, WebRTC UDP outside the proxy and DNS prefetch turned off.
- The proxy resolves each host itself, refuses private, loopback, link-local, CGNAT, reserved and metadata addresses (IPv4-mapped and embedded IPv6 forms included), and connects to the address it checked, so a name cannot resolve differently between check and connect.
- That covers every request a page makes: navigations and redirects, images and scripts, `fetch()` from page code, frames, downloads, and WebSockets over `wss`. Plain `ws` through the proxy is refused.
- Only `http` and `https` pages open; `file:`, `chrome:` and `view-source:` are refused, and a page that lands on a refused address is left for a blank page before anything is read from it.
- `upload` copies a file from the task's folder through the box into a temporary folder in core, hands it to the file input and deletes it. `download` saves into a temporary folder in core, then into the task's folder under the server's name, never over an existing file, and deletes the temporary copy. Either refuses a file over `uploadMb` (Settings, Limits).
- Each task has its own session. It closes `browserIdleMinutes` (Settings, Limits) after the last step once nobody watches it, holds control or has a browser step waiting on the user. Nothing from it is kept after it closes.

The live view (Browser in a task's menu or header) shows that session's page as it is drawn. Only a signed-in viewer reaches it, and only from Cortex's own origin, since a browser sends cookies with a WebSocket handshake from any page. A viewer watches until it takes control; then its clicks, keys and typed text reach the page with no approval, and the agent's next browser step waits until control is handed back, taken from another device, or the run is stopped. Closing the panel keeps control, so a reload or a trip to another app comes back holding it. After that, the agent must read the page again before it acts on an element. A `handover` step asks the user to take over (a captcha, a sign-in, a one-time code) and waits like an approval; a run nobody is watching is refused one.

What it does not stop:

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

- Adding a tab gives its whole site, not one page: in that tab a task can go anywhere on the site as the user.
- Chrome puts a tab that a page opens in its opener's group. Only a tab that was elsewhere before counts as added by the user, so a page cannot share a site by opening it.
- Taking a tab out of the group takes it from Cortex. Cortex sees no other tab of the user's.
- Chrome's own site permissions limit nothing here: the extension has access to every site, and its `debugger` permission would reach them regardless. The extension's check is the limit.
- The border, label and cursor drawn in a tab are only a display: the page can hide or imitate them. They have nothing to press, since a button there could be pressed by the task's own click or by the page.
- The extension checks the page's site before each command, so a page that moved is not acted on.
- The extension holds a page that tries to leave for a site that is not allowed, by a link, a redirect or a script, before the request is sent. A new tab on such a site is closed at once, but its first request may already have left.
- Frames from other sites load, since pages break without them. A task's steps leave out their text, but a screenshot shows them as the user would see them.
- Cortex's own address and apps, `localhost` and IP addresses never open there: signed in to Cortex, a task could approve its own requests.
- The tool has no `eval`, `upload` or `download`. The extension takes a short list of DevTools commands, which limits mistakes, not core: on an allowed site its scripts can read what the page's own can, sign-in tokens in local storage included.
- While a hand-over waits for the user, nothing is attached or held, so they can go to any site to sign in; the task still acts only on allowed ones.
- Chrome shows a bar while it is attached. Cancel on that bar, or Stop in the extension, turns Cortex off there, until the user presses Turn on in the extension: the extension ends the connection, and tasks wait as they do for a browser that is away. Tabs leave the group and stay open `browserIdleMinutes` after the last step, or at once when the task is deleted or set to another browser.

On an allowed site, Auto runs reading, typing, choosing and following links without review; other clicks and keys, such as Enter, go to the reviewer. Strict asks before each change. A card and the reviewer get the element's name from the page and its site, not the model's description of them.

**Connection.** The extension's script in an open Cortex tab opens `/api/link` with the user's own sign-in, so a sign-in proxy and core's session and origin checks apply as to any request, and there is no other key to steal. Core ends it within half a minute of that device signing out, and it ends when the last Cortex tab closes. The extension works for the one address the user pressed Connect on, over HTTPS or on this computer. It may read every page, so it can see Cortex's connect page and ask by itself, but its script runs only in that Cortex's tabs. Any site can imitate that page, so nothing connects without the user's press in the popup, which names the address the browser shows.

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

`web_fetch`, `web_search` and connection URLs go through the same proxy, checked again on every redirect, with credentials dropped across origins. Where the environment sets a proxy for the scheme (`HTTP_PROXY`, `HTTPS_PROXY` or `ALL_PROXY`, not SOCKS), they go out through that one instead, and it or a host in `NO_PROXY` is looked up a second time after the check: a network that allows only its own proxy would otherwise block them. A connection's "Allow local network address" switch lets exactly its own host and port through and nothing else.

## Connection sign-in

An MCP connection sends the headers the user added, if any, with every request to that server. Cortex asks the server for its tools, and signs in with OAuth if the server refuses. A header named Authorization takes the place of that sign-in.

- **Where:** Cortex finds the sign-in server from the server's refusal or its well-known address, and asks for tokens meant for that server only (`resource`).
- **As whom:** OAuth registers Cortex with the server when the server allows it. A server that does not (GitHub's) needs the Client ID of an OAuth app, with an optional secret, sealed like any credential.
- **Through the browser:** the callback URL holds the connection's id, because with one shared address a malicious server could receive a code meant for another.
- **By code:** with an entered client, the row shows a code to type at the provider's page when the server offers one, while core asks for the tokens at the pace the server sets, so no callback address is needed. A client the provider does not let sign in by code goes through the browser. A restart during that wait leaves the code with "Start again".
- **After:** refresh tokens are stored and used, one refresh at a time for a server, since many cancel a token used twice.
- **Sign out:** core deletes the tokens and keeps the client ID and tool settings. It does not revoke them at the provider, where the user can remove Cortex.

## Mail and calendar

A mail connection signs in over IMAP, and sends over SMTP, with one app password, sealed in the vault like any connection token. `send` sends a message, a reply (with `In-Reply-To` and `References`, so it stays in its thread) or a forward (the original text quoted, without attachments), and always asks: the slip shows every recipient, Bcc included, the subject and the whole body. A reply or forward reads its original through the same allowlist check as `read`. `draft` saves to Drafts for the user to send, and `deliver_to_self` puts a message in the user's own Inbox.

**The allowlist is the boundary.** Each mail connection has a list of folders and a list of addresses, chosen in Settings, Connections. A message is visible when it is in a listed folder, or when it was addressed to a listed address. The mail adapter in core checks this on every call:

- `search` and `read` reach listed folders without asking the server about any other. A message id names its folder, so an id from another folder is refused unless the message itself was addressed to a listed address.
- `move` works only on visible messages and only into listed folders, and `flag` only on visible messages.
- `draft` and `deliver_to_self` only add a message. They do not make Drafts or the Inbox readable.
- Gmail labels are folders over IMAP. `[Gmail]/All Mail` and the like are outside the list unless chosen; **All mail** admits every message in the account and shows a warning.
- With both lists empty, nothing is read.

Addresses are patterns where `*` matches any run of characters, such as `you+cortex@gmail.com`, `*@duck.com` or one forwarding alias. They are compared with a plain scan, not a regular expression, because the text comes from headers anyone can write. A pattern that would match nearly every address is refused; All mail is the explicit choice for that.

- A message is admitted when its `Delivered-To`, `X-Original-To`, `To` or `Cc` names an allowed address; `From` is never matched. A sender can write any of these, but that only admits their own message, which they could send to the address anyway; the rules decide which of your mail Cortex reads, not who can reach it.
- In a folder that is not listed, `search` asks the server to narrow by recipient, then checks every result again before listing it. `read`, `move` and `flag` check the message again by its id.
- Anyone can send mail to an allowed address, so this decides which mail Cortex reads, not who can reach it.

The tool descriptions name the listed folders, but nothing a model sends can widen the list. What stays true inside it: a model that can read a folder reads every message in it, and mail is untrusted text, so in Auto the writes above other than `send` go to the reviewer and in Strict they ask.

The IMAP and SMTP servers are reached at addresses that passed the address check, with their certificates checked against their names. The SMTP server is `?smtp=host:port` on the connection's address, or the IMAP host with `smtp.` for `imap.`; port 465 uses TLS from the start, any other port must offer STARTTLS. `imap://` without TLS, and SMTP without TLS, are accepted only for the host allowed by "Allow local network address". Some providers refuse app passwords (Outlook.com may need Microsoft sign-in, which Cortex doesn't support yet); the form shows the server's own answer.

A calendar connection is a private `.ics` link. The link is a credential: it is sealed, and the row keeps only its host. It has one tool, `events`, which reads; nothing writes to a calendar.

## What Cortex does not defend against

- Someone with shell access to the host or the Docker daemon.
- A model provider reading what is sent to it.
- A command the user approved.
