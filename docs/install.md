# Install, access and update

Cortex runs from a checkout with Docker Compose: `core` (the web app, the API, the store and the loop) and `box` (the workspace and every command), built from one `Dockerfile`. Models run elsewhere: a local Ollama, Ollama Cloud, or any OpenAI-compatible server. It needs about 2 GB of disk for the image and 1 GB of memory.

```sh
git clone https://github.com/slashtechno/cortex && cd cortex
docker compose up --build -d --wait
docker compose exec core cortex password show
```

The first start generates a password; `cortex password show` prints it until the first sign-in, and `cortex password set` sets your own from stdin. Overrides go in a `.env` beside `compose.yml`; [reference.md](reference.md#environment) lists them. `CORTEX_DATA_DIR`, `CORTEX_WORK_DIR` and `CORTEX_SKILLS_DIR` put the data on host folders instead of named volumes.

Each port a task opens in the box gets a hostname of its own, and opens in a browser signed in to Cortex. Settings, Access shows both for the current browser.

| Way in | Cortex at | Port 8000 at |
|---|---|---|
| Laptop | `http://localhost:8791` | `http://p8000.localhost:8791` |
| LAN | `http://192.0.2.10:8791` | `http://p8000.192-0-2-10.sslip.io:8791` |
| Your own proxy | `https://cortex.example.com` | `https://p8000.cortex.example.com`, or `https://p8000-cortex.example.com` |
| Tailscale sidecar | `https://cortex.<tailnet>.ts.net` | `http://p8000.100-64-1-2.sslip.io:8791` (tailnet only) |

Push notifications and installing Cortex as an app need HTTPS.

## Laptop

Install Docker Desktop or OrbStack, and Ollama if models run locally (`ollama pull gemma4:e2b`). Run the commands above, open `http://localhost:8791` and sign in; setup offers the Ollama it finds at `host.docker.internal:11434`.

Core is published on `127.0.0.1` only; `CORTEX_PORT` changes the port. Sleep needs nothing: the containers pause with the machine. A run whose model call broke off while asleep ends as Failed; edit its last message and choose Retry.

## LAN or home server

In `.env`:

```sh
CORTEX_BIND=0.0.0.0
```

Open `http://<server-address>:8791`. An IP address needs no other setting. App names use sslip.io, a public DNS service that resolves `p8000.192-0-2-10.sslip.io` to `192.0.2.10`, so the device needs working DNS.

- If Ollama runs on the server, core reaches it at `host.docker.internal:11434` once it listens beyond localhost (`sudo systemctl edit ollama`) and the firewall lets Docker's networks in:

  ```
  [Service]
  Environment="OLLAMA_HOST=0.0.0.0"
  # Optional: use an integrated GPU, which Ollama skips by default; `ollama ps` shows the processor
  Environment="OLLAMA_IGPU_ENABLE=1"
  ```

  ```sh
  sudo ufw allow from 172.16.0.0/12 to any port 11434 proto tcp
  ```
- In Settings, Storage, check that the nightly backup ran, then copy `backups/` off the machine ([operations.md](operations.md#backups)).
- Before backups leave the machine, set `CORTEX_SECRETS_KEY` in `.env` (`openssl rand -base64 32`) and keep a copy elsewhere: backups then hold no key ([operations.md](operations.md#secrets-key)).

## Behind your own proxy

A reverse proxy ends HTTPS and forwards to core. It must pass the `Host` header unchanged, not buffer responses (the live stream is server-sent events), and allow idle connections of at least an hour. In `.env`:

```sh
CORTEX_URL=https://cortex.example.com
CORTEX_PROXY=caddy   # the proxy's container name or address: its X-Forwarded-For counts for sign-in limits
```

Core answers to that name, takes requests to it as sent over its protocol (so the session cookie is Secure and passkeys use that origin), and opens apps at `p<port>` under it. Any other name gets a page saying to set `CORTEX_URL`. `CORTEX_URL` takes several addresses separated by spaces, such as a tailnet name and a public one; each signs in and opens apps on its own.

Apps need a wildcard name, `*.cortex.example.com`, with its DNS record and certificate. Where a certificate covers only one level below the domain (Cloudflare's free one, or an existing `*.example.com`), put apps beside Cortex instead:

```sh
CORTEX_APPS_URL=https://p{port}-cortex.example.com   # {port} in the first name; covered by *.example.com
```

The proxy then sends `*.example.com` to core after every name it serves itself, as a catch-all; core answers only Cortex's and its apps' names and 404s the rest.

### Join the proxy's Docker network

A proxy in Docker reaches core on its network. `compose.proxy.yml` puts core's side of the stack there, where it is `<project>-core:8792` (`cortex-core:8792`); the box stays off it. In `.env`:

```sh
COMPOSE_FILE=compose.yml:compose.proxy.yml
CORTEX_PROXY_NETWORK=caddy   # the proxy's network
```

Core's own port stays on `127.0.0.1`. On a VPS, leave `CORTEX_BIND` unset: Docker's published ports bypass host firewalls such as ufw. On a 1 GB VPS, add 1 to 2 GB of swap. Turn on two-factor sign-in in Settings, Account.

Caddy on the host, with a DNS provider module for the wildcard certificate:

```caddy
cortex.example.com, *.cortex.example.com {
	tls {
		dns cloudflare {env.CF_API_TOKEN}
	}
	reverse_proxy 127.0.0.1:8791 {
		flush_interval -1
	}
}
```

With caddy-docker-proxy, the same as labels in a `compose.override.yml`, which Compose reads beside `compose.yml`:

```yaml
services:
  core:
    labels:
      caddy: cortex.example.com, *.cortex.example.com
      caddy.reverse_proxy: "{{upstreams 8792}}"
```

### Sign in through the proxy

A sign-in proxy (Tinyauth, Authelia, Authentik, oauth2-proxy) can sign you in to Cortex. It names the user in `Remote-User`; Caddy renames another header with `copy_headers X-Auth-Request-User>Remote-User`. In `.env`:

```sh
CORTEX_SIGN_IN_PROXY=caddy   # the proxy whose Remote-User is believed
CORTEX_PROXY_USER=alice      # its name for you; another user is refused
```

A browser the proxy sends as that user is signed in to Cortex without the password, and its apps then open without asking. Cortex's own sign-in still works on every other way in, such as `localhost` or a tunnel. The proxy must remove a client's own copy of the header: Caddy's `forward_auth` does for each header in `copy_headers`. Never name a tunnel or a plain forwarding proxy here: it passes on whatever a client sends.

Put only Cortex's own name behind the proxy's sign-in, not the app names: apps check Cortex's sign-in themselves. When the proxy's sign-in ends, the page reloads so the proxy can ask again.

To [connect your own browser](operations.md#your-own-browser), let `/api/link` through without the proxy's sign-in: the extension has no session there, and core checks its key.

A proxy's cookie set for a parent domain also reaches the app names. Remove it, and the identity headers, on the apps site. With Caddy, for cookies named `<prefix>…` (such as `tinyauth-`, `authelia_session`, `_oauth2_proxy`):

```caddyfile
reverse_proxy cortex-core:8792 {
	header_up Cookie "(?:^|; )<prefix>[^=;]*=[^;]*()" "$1"
	header_up Cookie "^; ()" "$1"
	header_up -Remote-User
}
```

### A Cloudflare tunnel

`cloudflared` connects out to Cloudflare, so no port is opened. Point the public hostname at the proxy, or at core (`http://cortex-core:8792` on the network above), and give apps a name one level deep, which Cloudflare's free certificate covers:

```sh
CORTEX_URL=https://cortex.example.com
CORTEX_APPS_URL=https://p{port}-cortex.example.com
CORTEX_PROXY=cloudflared   # the container the tunnel reaches core from: its X-Forwarded-For counts for sign-in limits
```

In the tunnel's rules, `cortex.example.com` and `*.example.com` go to it, after any other `example.com` hostname. Without a sign-in proxy in front, anyone on the internet reaches Cortex's sign-in page: turn on two-factor first.

## Tailscale sidecar

The `tailscale` profile adds a sidecar with its own machine name on your tailnet, separate from any Tailscale on the host, and opens no port. In `.env`:

```sh
COMPOSE_PROFILES=tailscale
TS_AUTHKEY=tskey-auth-...
CORTEX_TS_NAME=cortex
```

Then `docker compose up -d --wait`. Without `TS_AUTHKEY` the sidecar waits and Settings, Access shows its sign-in link. The tailnet needs MagicDNS and HTTPS certificates on. A refused key (expired, revoked or mistyped) shows as "Auth key refused" with Tailscale's reason; replace or remove `TS_AUTHKEY`. Turning Serve on asks for the certificate; until it is issued, about a minute, the first visit waits on it.

Settings, Access, Tailscale mode: **Off** joins the tailnet and serves nothing; **Serve** is HTTPS on your tailnet at `https://<CORTEX_TS_NAME>.<tailnet>.ts.net`; **Funnel** puts the same address on the internet and needs two-factor sign-in.

With Serve or Funnel on, the sidecar also forwards port 8791, tailnet only, to core's port, where ports in the box open at `http://p<port>.<sidecar-ip-dashed>.sslip.io:8791`. Cortex itself also answers there at the sidecar's address, over plain HTTP.

- They are plain HTTP inside the tailnet's encrypted tunnel, so service workers, the clipboard, camera, microphone and push do not work in them.
- A tailnet policy that limits ports must allow `tcp:8791` to the sidecar, as well as 443.
- Some resolvers (routers, Pi-hole with rebinding protection) refuse a public name that resolves to a tailnet address. In the Tailscale admin console, DNS, add a nameserver such as `1.1.1.1` restricted to `sslip.io` (split DNS).

## Update

```sh
git pull && docker compose up --build -d --wait --remove-orphans
```

With `CORTEX_IMAGE` set to a published image, run `docker compose pull && docker compose up -d --wait` instead: nothing is built. Images exist for amd64 and arm64: `ghcr.io/slashtechno/cortex:latest` follows `main`, `:sha-<commit>` pins one commit of it, and `:<version>` a release.

`.env` is kept. On the first start of a new version, before it changes the database, core copies `cortex.db` to `backups/snapshots/pre-<version>-<time>.db` in the data volume and keeps the last five.

## Roll back

A version refuses to start on a database a newer version has opened, and its log says so. To go back from, say, 0.8.0 to 0.7.0:

```sh
docker compose down
git checkout <tag-or-commit>
docker compose run --rm --no-deps --entrypoint ls core /data/backups/snapshots
docker compose run --rm --no-deps --entrypoint cp core /data/backups/snapshots/pre-0.8.0-<time>.db /data/cortex.db
docker compose up --build -d --wait
```

Anything done in 0.8.0 after that snapshot is lost from the database; workspace files are not touched. A full backup restores the workspace too: see [operations.md](operations.md#restore).

## Uninstall

`docker compose down` stops Cortex and keeps its data. `docker compose down -v` also deletes the volumes: the database, the secrets key, the workspace and every backup inside the data volume.
