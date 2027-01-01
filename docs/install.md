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

## Signing in through a login server

If you run a login server with OpenID Connect, such as Tinyauth, Pocket ID or Authentik, people can sign in to Cortex with it.
Create a client there with the redirect address `https://cortex.example.com/oidc/callback`, one for each address you open Cortex
at. Then put these in `.env`:

```sh
CORTEX_OIDC_ISSUER=https://auth.example.com
CORTEX_OIDC_CLIENT_ID=cortex
CORTEX_OIDC_CLIENT_SECRET=...
CORTEX_ADMIN=your-username-there
```

It is then the only way in: passwords, codes and passkeys in Cortex are off. `CORTEX_OIDC_ONLY=false` keeps them on beside it. You are the admin. Add the others in Settings, People,
by their usernames, which have to match exactly. To rename somebody, do it in Cortex and at the login server.

The username is how Cortex knows who it is. So this is not for a login server where people can change their own username: whoever
took yours would be you here. The same goes for giving somebody a username that another person here still has.

You can switch later, and nobody loses anything:

- **To a login server.** First rename everybody in Settings, People to their username there, yourself included. If you are the
  only one here, Cortex calls you what `CORTEX_ADMIN` says at every start, so you can skip this.
- **Back to passwords.** Take out the three `CORTEX_OIDC_` lines. Passwords, codes and passkeys from before work again, with the name you have now. For whoever has
  none, see [Locked out](#locked-out).

The login server is only asked when somebody signs in. After that, a browser stays signed in to Cortex for 90 days. So if you remove
somebody there, or a device is lost, also press "Sign out everywhere" in Settings, People. Your own browsers are in
Settings, Profile.

## Settings

Lines in `.env`, beside `compose.yaml`. `docker compose up -d` applies a change.

| Name               | What it does                                                           |
| ------------------ | ---------------------------------------------------------------------- |
| `CORTEX_URL`       | The address you open. Cortex uses it in the first link it prints.      |
| `CORTEX_BIND`      | `0.0.0.0` lets other computers on your network connect, without HTTPS. |
| `CORTEX_POUCH_URL` | The pouch address that is filled in for you.                           |
| `CORTEX_ADMIN`     | The name of the first person, if not `admin`.                          |
| `CORTEX_OIDC_…`    | See [the login server](#signing-in-through-a-login-server).            |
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

With a login server, recover your sign-in there, or [go back to passwords](#signing-in-through-a-login-server) first.

An admin can give anybody else a new link with "Reset password" in Settings, People. If you are the only admin, this prints a
link for you:

```sh
docker compose stop cortex
docker compose run --rm --no-deps cortex node server/auth/invite.ts
docker compose start cortex
```
