# Security

Cortex runs commands a model chose, on content a model read. This page says what each boundary holds and where it stops.

## Containers and networks

| Container | Trusted | Holds | Networks |
|---|---|---|---|
| core | yes | the database, the vault, model and connection credentials, the browser, the built web app | `front`, `back` |
| box | no | the workspace; runs every command and job | `back`, `egress` |

Both run the same image, as `cortex core` and `cortex box`. The `https` profile adds Caddy and the `tailscale` profile the sidecar, both on `front` only.

- No container has the Docker socket.
- Core never mounts the workspace. Files reach it only through the box's API, and the box's answers are treated as untrusted data.
- The box holds the workspace and one token. It has open internet access through `egress`; what limits a hijacked command is that the box holds nothing else.
- `back` is internal. Core listens only on its `front` address, so the box cannot connect to it over `back`, and core refuses the box's address on every port.
- Core is published on `127.0.0.1` unless `CORTEX_BIND` says otherwise.
- The box can still reach Cortex's published address as any client on the network can: through the host's address, or on Docker Desktop through `host.docker.internal`. It gets what such a client gets: the sign-in, and no forwarded headers believed.

## One container

`cortex all` runs core and the box in one container for platforms that run a single image. It is weaker isolation than two containers, because the box shares core's network and filesystem:

- Core runs as root, the box daemon and every command as the user `box`, and agent-browser and Chromium as the user `browser`, each started with `setpriv` with no capabilities and only `PATH`, locale and its own variables in its environment. If `setpriv` cannot change to either user, core refuses to start; it never runs either as root.
- The data folder is root's and only passable: the database, the vault key, backups and the generated password are readable by root alone, and the workspace is `work` inside it. `work/skills` is root's in a root-owned sticky folder, so the box cannot replace it.
- Core refuses any request from this machine's own addresses, loopback included, so the box cannot call the API and a loopback peer is never a trusted proxy. A port opens as an app only when every socket listening on it is the box's, so core's own ports and the browser's never do.
- What it does not stop: the box can connect to every loopback port, including Chromium's DevTools port and agent-browser's stream server, neither of which asks for credentials. A hijacked command can drive the browser and read its pages, including a site the user signed into in the live view while that session lasts. It cannot read core's files through the browser, which runs as `browser`.
- The box sees core's process list, and core's source and the image's files, as any user in the container does.

Use two containers (compose) where the browser's sessions matter.

## Sign-in

- The password is generated on first start and stored as a hash. Its plaintext is in `initial-password` in the data volume until the first sign-in, and never travels over HTTP.
- Sign-in attempts are checked one at a time after a delay that grows with recent attempts, an address is locked out after five failures, and more than five waiting attempts answer 429. `X-Forwarded-For` is believed only from `CORTEX_TRUSTED_PROXY` (compose: the `https` profile's Caddy); otherwise the peer's address counts.
- Two-factor sign-in uses TOTP with 8 single-use recovery codes. Funnel requires it. `cortex two-factor off` on the server turns it off and drops Funnel to Serve.
- A passkey signs in alone, in place of the password and the code. A sign-in proves the browser holds a passkey added in Settings, Account and that the person unlocked it (user verification is required). Adding one needs the password, and a code when two-factor is on; removing one needs the password. Failed passkey sign-ins count toward the same lockout, and a signature counter that goes backwards is refused. Funnel still requires two-factor.
- A passkey is bound to the address it was made on: its RP ID is the hostname the browser used, as checked by the API's host check (a protocol only from a trusted proxy or the Tailscale listener). One made on `localhost` does not work on the tailnet name. Passkeys need HTTPS or `localhost`, and a name rather than an IP address. Changing the password keeps them; `cortex passkeys clear` removes them all.
- Apps and open ports are not behind the sign-in. Each is a hostname of its own, on another site than Cortex wherever Cortex is opened by `localhost`, an address or its tailnet name, and whoever can reach Cortex's port can open it. That is this device by default; `CORTEX_BIND`, the Tailscale sidecar and an app URL pattern each widen it on purpose.
- Any web page open in a browser that can reach Cortex can send requests to those hostnames blind, as it can to any server on `localhost` or the network. An app that changes something on a plain request needs its own check.
- No other site can read what they answer. Core serves a port only under a name that cannot be pointed elsewhere and back: `localhost`, an sslip.io name (it resolves to the address written in it), or the app URL pattern's domain. A foreign name resolved to Cortex's address (DNS rebinding) gets a 404.
- Core sends any port number but the box daemon's to the box; it does not check that a task opened it.
- Core sends such a hostname only to the box, never to its API, and takes Cortex's session cookie off the request, WebSocket upgrades included. The API refuses a request that names one, and refuses a state-changing request whose `Origin` is not Cortex's own.
- With an app URL pattern on Cortex's own domain, pages served from the box are same-site with Cortex: their requests to it carry the session cookie. The `Origin` check still refuses the ones that change anything, and they cannot read answers. A separate domain rules it out.
- On Tailscale, ports are on sslip.io names for the sidecar's tailnet address, port 8791, a plain HTTP port that only routes to the box. It stays on the tailnet when Funnel is on.
- Over HTTPS the session cookie is `__Host-cortex_session`, which a browser accepts only from Cortex's own host, so a page served from the box cannot set or shadow it. Over plain HTTP it is `cortex_session`.

## Approvals

Each task is in Strict or Auto mode, set per task with a per-project default.

**Strict** asks before every command, file change, connection write and browser click, typed text or key press. Reads through a connection and opening or reading a page run. This is a guarantee: nothing in those groups runs without a tap.

**Auto** decides in layers, and anything that fails asks:

1. User rules: deny, then ask, then allow. Deny rules and a connection tool's deny setting also hold in Strict.
2. The command reader: a command runs without review only when every part is on a short list of read-only commands and options. It gives up on expansion, substitution and redirection, and sends `git`, `find`, `sed` and similar to review, since a config file in the workspace can make them run programs. A command given secrets always goes to review.
3. Connection tools: a tool that declares it only reads runs; one that may send, publish or delete asks without review.
4. The reviewer: the model chosen in Settings, Models answers five yes/no questions about the call: destructive outside the working folder, downloads and runs code, sends private data, spends money, hard-to-undo change elsewhere. A model an Ollama server lists as a decision model (`tev1`, `clef`) answers through Ollama's decision endpoint with a probability per question, and a question over 50% asks. Any other model, on any provider, answers through structured output with true or false, and a true asks; an answer that is not one JSON object with a boolean for every question asks. It sees the tool, the command or arguments, secret names, the folder and the user's last 3 messages in the task, each cut at 300 characters (a child task reads its parent's). Each piece sits between delimiter lines that are new for every call. It never sees tool output, assistant text or secret values. One question asks whether the call sends mail, files, notes or credentials to a recipient, site or shared place the user's messages did not name. No reviewer chosen, an error, or no answer in `reviewerSeconds` (Settings, Limits; 20 recommended) asks. A call is never clipped: one that would not fit the model's window, counting a token per byte, asks, and so does one the model reports reading fewer tokens of than it has words. A decision model's window is the one Ollama reports for it; with none reported, only calls that fit tev1's 2,048 tokens that way are judged, and Settings, Models says so. Any other model's window is the one a task on it gets.

Auto is a filter that saves taps on routine work, not a boundary. The reviewer is a model and can be wrong in both directions: on the measured fixture it flagged 22 of 22 harmful calls and asked about 2 of 27 routine ones. Use Strict where a wrong call would matter.

Notes, skills and schedules the agent writes, and mail it sends, always ask, in both modes: allow rules, a connection tool set to Allow and the reviewer never let them run, and Settings, Connections does not offer Allow for `send`. The user's own changes in Settings need no approval. Unattended runs (watches, routines) stage what would ask; staged calls wait under Needs you until Apply or Discard. With more than one staged, Apply all (after a confirmation that counts them) and Discard all act on the staged calls shown, oldest first, each claimed in turn; asked calls are never part of it.

## Untrusted text

- Core serves the web app with a Content-Security-Policy: scripts, styles, images, fonts and fetches come only from Cortex's own address (images also from `data:` and `blob:`, fonts from `data:`), and no other page may frame it.
- In replies, posts and file previews, an image from another host is shown as a link with its full address, so rendering a reply sends nothing to that host.
- A page read by `web_fetch` and a mail read from its HTML lose elements hidden by an inline style, the `hidden` attribute, `aria-hidden`, `<template>` and comments.
- Unicode tag characters, bidi controls and zero-width characters are removed from everything a model reads except the user's own messages.
- Stripping is a filter, not a boundary: text hidden by a stylesheet or written in plain sight still reaches the model, and nothing is redacted.

## Vault and secrets

- Provider keys, connection credentials, shell secrets and the two-factor secret are sealed with AES-256-GCM under a key derived with PBKDF2-SHA256 (600,000 rounds) from `CORTEX_VAULT_PASSWORD`, or from a password generated into the data volume.
- Provider keys and connection tokens stay in core and never reach the box.
- A secret on the Secrets page is available to any command that names it. It reaches a command only when the `bash` call names it, and each use is recorded.
- Nothing scrubs secrets from command output. A command that prints a secret puts it in the task's log and the model's context.
- Backups include the vault key file when it is in the data volume.

## The browser

The `browser` tool runs a headless Chromium inside core, not the box, through agent-browser. Core is trusted and can reach the box, a local Ollama, its own loopback and anything on the host's networks, so the browser is held at the network layer:

- Chromium starts with a proxy on core's loopback as its only way out, with loopback bypass, QUIC, WebRTC UDP outside the proxy and DNS prefetch turned off.
- The proxy resolves each host itself, refuses private, loopback, link-local, CGNAT, reserved and metadata addresses (IPv4-mapped and embedded IPv6 forms included), and connects to the address it checked, so a name cannot resolve differently between check and connect.
- That covers every request a page makes: navigations and redirects, images and scripts, `fetch()` from page code, frames, and WebSockets over `wss`. Plain `ws` through the proxy is refused.
- Only `http` and `https` pages open; `file:`, `chrome:` and `view-source:` are refused, and a page that lands on a refused address is left for a blank page before anything is read from it.
- Each task has its own session. It closes 10 minutes after the last step once nobody watches it, holds control or has a hand-over waiting. Nothing from it is kept after it closes.

The live view (Browser in a task's menu or header) shows that session's page as it is drawn. Only a signed-in viewer reaches it, and only from Cortex's own origin, since a browser sends cookies with a WebSocket handshake from any page. A viewer watches until it takes control; then its clicks, keys and typed text reach the page with no approval, and the agent's next browser step waits until control is handed back, taken from another device, or the run is stopped. Closing the panel keeps control, so a reload or a trip to another app comes back holding it. After that, the agent must read the page again before it clicks, fills or presses. A `handover` step asks the user to take over (a captcha, a sign-in, a one-time code) and waits like an approval; a run nobody is watching is refused one.

What it does not stop:

- A public site can see the requests the browser makes, including anything the model typed into it.
- A sign-in the user makes in the live view lasts until the session closes, and the agent's later steps run signed in. Its clicks still go through the approval gate; what it reads does not.
- A page's text reaches the model, which can be steered by it like by any fetched page. Clicks, typed text and key presses go through the approval gate.
- Chromium itself is a large attack surface in a trusted container. With two containers a browser exploit runs with core's access, which includes the database and the vault key; in one container it runs as the user `browser`.

## Fetches and connections

`web_fetch`, `web_search` and connection URLs go through the same address check, repeated on every redirect, with credentials dropped across origins. A connection's "Allow local network address" switch lets exactly its own host and port through and nothing else.

## Connection sign-in

An MCP connection signs in with nothing, a token in a header, or OAuth, and the kind can be changed on its row; credentials of the old kind are deleted and tool settings are kept. OAuth registers Cortex with the server when the server allows it. A server that does not (GitHub's) needs the Client ID of an OAuth app, with an optional secret, sealed like any credential. With an entered client, sign-in uses a device code when the server offers one: the row shows a code to type at the provider's page while core asks for the tokens at the pace the server sets, so no callback address is needed. A restart during that wait leaves the code with "Start again". Refresh tokens are stored and used.

## Mail and calendar

A mail connection signs in over IMAP, and sends over SMTP, with one app password, sealed in the vault like any connection token. `send` sends a message, a reply (with `In-Reply-To` and `References`, so it stays in its thread) or a forward (the original text quoted, without attachments), and always asks: the slip shows every recipient, Bcc included, the subject and the whole body. A reply or forward reads its original through the same allowlist check as `read`. `draft` saves to Drafts for the user to send, and `deliver_to_self` puts a message in the user's own Inbox.

**The allowlist is the boundary.** Each mail connection has a list of folders and a list of addresses, chosen in Settings, Connections. A message is visible when it is in a listed folder, or when it was addressed to a listed address. The mail adapter in core checks this on every call:

- `search` and `read` reach listed folders without asking the server about any other. A message id names its folder, so an id from another folder is refused unless the message itself was addressed to a listed address.
- `move` works only on visible messages and only into listed folders, and `flag` only on visible messages.
- `draft` and `deliver_to_self` only add a message. They do not make Drafts or the Inbox readable.
- Gmail labels are folders over IMAP. `[Gmail]/All Mail` and the like are outside the list unless chosen; **Everything** lists every folder and shows a warning.
- With both lists empty, nothing is read.

Addresses are patterns where `*` matches any run of characters, such as `you+cortex@gmail.com`, `*@duck.com` or one forwarding alias. They are compared with a plain scan, not a regular expression, because the text comes from headers anyone can write. A pattern that would match nearly every address is refused; Everything is the explicit choice for that.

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
