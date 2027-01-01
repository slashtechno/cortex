# Installing

Cortex is one container with one folder of data. It needs a [pouch](https://github.com/slashtechno/pouch)
server, where the agents work. What to do once it runs is in [Using Cortex](using.md).

## With a pouch server you have

```sh
git clone https://github.com/slashtechno/cortex && cd cortex
docker compose up -d
docker compose logs cortex
```

The log has a link in it. Open it, and choose a name and a password. Cortex asks for your pouch server's address and
shows a code, which you approve on pouch's own page. It works however you sign in to pouch.

Boxes made by an older pouch allow only 10 commands at a time. If you see "Channel open failure", run this in the box, and
then restart it:

```sh
echo MaxSessions 1000 | sudo tee -a /etc/ssh/sshd_config.d/pouch.conf
```

Cortex only answers on the machine it runs on until you choose a way to reach it, below.

## Everything on one computer

To try it out. Both run in Docker, and the first start takes some minutes.

```sh
echo COMPOSE_FILE=compose.yaml:compose.pouch.yaml > .env
docker compose up -d
docker compose logs pouch cortex
```

Each log has a link in it. Open pouch's first, then the one from Cortex, and connect it to `http://localhost:8080`.
On a laptop, work pauses while it sleeps and goes on when it wakes.

## Reaching it from elsewhere

Use HTTPS. Notifications, passkeys and adding Cortex to a phone's home screen need it.

Once it has HTTPS, turn on "Notifications on this device" in Settings, Profile. On an iPhone, add Cortex to the home
screen first, and do it there.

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

## Updating and backups

```sh
git pull && docker compose pull && docker compose up -d
```

Work that was going on continues by itself.

The image follows the newest code. To stay on one version, put `sha-` and the full id of a commit in place of `main` in
`compose.yaml`. To run your own changes instead, use `docker compose up -d --build`.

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

An admin can give anybody else a new link with "Reset password" in Settings, People. If you are the only admin, this prints a
link for you:

```sh
docker compose stop cortex
docker compose run --rm --no-deps cortex node server/auth/invite.ts
docker compose start cortex
```
