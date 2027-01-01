# Installing

Cortex is one container with one folder of data. It needs a [pouch](https://github.com/slashtechno/pouch)
server, where the agents work.

## With a pouch server you have

```sh
git clone https://github.com/slashtechno/cortex && cd cortex
docker compose up -d --build
docker compose logs cortex
```

The log has a link in it. Open it, and choose a name and a password. Cortex asks for your pouch server's address and
shows a code, which you approve on pouch's own page. It works however you sign in to pouch.

Boxes from before pouch raised SSH's limit run 10 commands at once. Then "Channel open failure" appears. To fix one, run
this in it, and then restart it:

```sh
echo MaxSessions 1000 | sudo tee -a /etc/ssh/sshd_config.d/pouch.conf
```

Cortex only answers on the machine it runs on until you choose a way to reach it, below.

## Everything on one computer

To try it out. Both run in Docker, and the first start takes some minutes.

```sh
echo COMPOSE_FILE=compose.yaml:compose.pouch.yaml > .env
docker compose up -d --build
docker compose logs pouch cortex
```

Each log has a link in it. Open pouch's first, then the one from Cortex, and connect it to `http://localhost:8080`.
On a laptop, work pauses while it sleeps and goes on when it wakes.

## Reaching it from elsewhere

Use HTTPS. Notifications, passkeys and adding Cortex to a phone's home screen need it.

**Tailscale.** Turn on HTTPS certificates in Tailscale's admin page, create an auth key there, and put these in `.env`:

```sh
COMPOSE_FILE=compose.yaml:compose.tailscale.yaml
TS_AUTHKEY=tskey-auth-...
CORTEX_URL=https://cortex.your-tailnet.ts.net
```

**A proxy you already run.** Send the hostname to `localhost:8792`. It has to pass WebSockets through, keep the
`Host` header, and not hold answers back (buffering). Set `CORTEX_URL` to the address. A proxy that runs in Docker itself cannot
reach `localhost`: put it in the network `cortex_default` and use `cortex:8792`.

## Settings

Lines in `.env`, beside `compose.yaml`. `docker compose up -d` applies a change.

| Name               | What it does                                                           |
| ------------------ | ---------------------------------------------------------------------- |
| `CORTEX_URL`       | The address you open. Cortex uses it in the first link it prints.      |
| `CORTEX_BIND`      | `0.0.0.0` lets other computers on your network connect, without HTTPS. |
| `CORTEX_POUCH_URL` | The pouch address that is filled in for you.                           |
| `TS_NAME`          | The name of the machine on your tailnet, if not `cortex`.              |

Without Docker, install Node 26 or newer and run `npm ci`, `npm run build` and `npm start`. Its data is then in the folder
`data`, or where `CORTEX_DATA` says, and it listens where `CORTEX_HOST` and `CORTEX_PORT` say.

## Models on your own machine

Add an account for a local server in Settings. From Docker, Ollama on the same machine is at
`http://host.docker.internal:11434/v1`. On Linux, Ollama has to listen on more than `localhost`: set
`OLLAMA_HOST=0.0.0.0`, and keep port 11434 closed to the outside. Agents send long instructions, so give the model a context
of at least 32,000 tokens (`OLLAMA_CONTEXT_LENGTH=32768`).

## OpenCode

OpenCode has free models that need no sign-in, and sells access to more. Add it in Settings, Accounts, then choose "Set up" in
the list of models of each box that should have it, and Done. [Its list](https://opencode.ai/docs/zen) says which free models learn from
what you send: give those a box without private files. A working session takes about 600 MB of memory.

## Your own browser

Add "Your own browser" in Settings, Connections. It shows how to install the extension. An agent can then ask for a site, and
the Cortex button in your browser asks you. After an update of Cortex, download the extension again if something in it
stops working.

## Updating and backups

```sh
git pull && docker compose up -d --build
```

Work that was going on continues by itself.

Cortex copies its database once a day and keeps a week of copies. Put one somewhere safe now and then:

```sh
docker compose cp cortex:/data/backups .
```

They hold your mail passwords and API keys, so keep them as safe as those. To go back to one:

```sh
docker compose stop cortex
docker compose run --rm --no-deps cortex sh -c "rm -f /data/cortex.db-* && cp /data/backups/2026-01-31.db /data/cortex.db"
docker compose start cortex
```

The files agents work on are in the boxes. `pouch backup` saves those.

## Locked out

An admin creates a new link for anybody in Settings, People. If you are the only one, this prints a link for you:

```sh
docker compose stop cortex
docker compose run --rm --no-deps cortex node server/auth/invite.ts
docker compose start cortex
```
