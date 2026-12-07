# Access

Cortex is one origin: the web app and its API at the same address, behind a sign-in. A port a task opens in the box gets a hostname of its own, `p<port>` under a name that depends on how Cortex is opened, and core sends that name to the port. An app is a port whose process the agent keeps running. Settings, Access shows the address in use and the form its ports take.

| Way in | Cortex at | Port 8000 at | HTTPS |
|---|---|---|---|
| Local | `http://localhost:8791` | `http://p8000.localhost:8791` | no |
| LAN | `http://192.0.2.10:8791` | `http://p8000.192-0-2-10.sslip.io:8791` | no |
| Own domain | `https://cortex.example.com` | `https://p8000.cortex.example.com` | yes |
| Tailscale sidecar | `https://cortex.<tailnet>.ts.net` | `http://p8000.100-64-1-2.sslip.io:8791` (tailnet only) | Cortex only |

Push notifications and installing Cortex as an app on a phone need HTTPS.

## Apps and open ports

- Activity lists every port a task has open, with its address as a plain link. It works for as long as the process runs.
- An app (`bash` with `name` and `port`, or Keep as app in Activity) restarts when it exits and stops after the app lifetime in Settings, Limits.
- These addresses have no sign-in. Whoever can reach Cortex's port can open them: this device by default, the network with `CORTEX_BIND=0.0.0.0`, the tailnet with the sidecar, and anyone who can reach the name with an app URL pattern.
- They never reach Cortex: core serves a port only under `localhost`, an sslip.io name or the pattern's domain, sends it only to the box, takes Cortex's session cookie off the request, and its API refuses any request that names one. The box daemon's own port is never served.
- Nothing publishes a box port in `compose.yml`. Core's one published port carries them all, so a new port needs no compose change, and the Tailscale sidecar publishes nothing.

## Local

The default. Core is published on `127.0.0.1:8791` and nothing else can reach it. `CORTEX_PORT` in `.env` changes the port.

## LAN

In `.env` beside `compose.yml`:

```sh
CORTEX_BIND=0.0.0.0
```

Then `docker compose up -d --wait`. Cortex answers on the machine's address. An IP address needs no setting. Port hostnames use sslip.io, a public DNS name that resolves `p8000.192-0-2-10.sslip.io` to `192.0.2.10`, so the device needs working DNS. `CORTEX_IP_DNS` in `.env` names another such service: it must resolve `<ip-dashed>.<domain>`, and names under it, to that IP, as `nip.io` does.

## Own domain

The `https` profile is the shortest way: see [install.md](install.md#vps-with-https). Any other front terminates HTTPS and proxies to Cortex's port. It must:

- pass the `Host` header through unchanged;
- not buffer responses (the live stream is server-sent events);
- allow idle connections of at least an hour;
- send `X-Forwarded-For` and `X-Forwarded-Proto`.

In `.env`:

```sh
CORTEX_URL=https://cortex.example.com
```

A name that is neither `CORTEX_URL`'s nor in `CORTEX_HOSTS` (more names, space-separated) is not served, and the answer says to set it.

Caddy on the host (example):

```caddy
cortex.example.com {
	reverse_proxy 127.0.0.1:8791 {
		flush_interval -1
	}
}
```

nginx on the host (example):

```nginx
server {
    listen 443 ssl;
    server_name cortex.example.com;
    # ssl_certificate and ssl_certificate_key here
    location / {
        proxy_pass http://127.0.0.1:8791;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
        proxy_read_timeout 1h;
    }
}
```

For apps and open ports, add a wildcard DNS record `*.cortex.example.com` with a wildcard certificate and proxy it the same way: ports open at `https://p<port>.cortex.example.com`. Another domain goes in Settings, Access as an app URL pattern such as `https://{app}.apps.example.com`. Anyone who can reach that name can open them, so put the front's own sign-in on the wildcard if it is public. Caddy issues wildcard certificates only with a DNS provider module.

### A front in Docker

A front that runs in Docker (Caddy, Traefik, cloudflared) cannot reach the host's `127.0.0.1`. Put core on the front's network with a `compose.override.yml` beside `compose.yml`, which Compose reads automatically:

```yaml
services:
  core:
    ports: !reset []   # optional: no port on the host, the front is the only way in
    environment:
      CORTEX_BIND: 0.0.0.0
      CORTEX_TRUSTED_PROXY: traefik   # the front's container name, so its forwarded headers count
    networks:
      proxy:
networks:
  proxy:
    name: traefik   # the front's network
    external: true
```

Point the front at `core:8792`. With `CORTEX_BIND=0.0.0.0` core also listens on its `back` address, and refuses the box's address there.

## Tailscale

The `tailscale` profile adds a sidecar with its own machine name on your tailnet, separate from any Tailscale on the host. In `.env`:

```sh
COMPOSE_PROFILES=tailscale
TS_AUTHKEY=tskey-auth-...
CORTEX_TS_NAME=cortex
```

Then `docker compose up -d --wait`. Without `TS_AUTHKEY` the sidecar waits, and Settings, Access shows its sign-in link. The tailnet needs MagicDNS and HTTPS certificates turned on.

If the tailnet refuses the key (expired, revoked or mistyped), Access shows "Auth key refused" with Tailscale's reason, and the sidecar restarts until the key changes. Replace `TS_AUTHKEY`, or remove it to sign in with a link.

The first HTTPS certificate takes about a minute. Core asks the sidecar for it as soon as Serve or Funnel is on, and Access shows "Getting a certificate" until it exists; the address times out until then. A sidecar that will not answer that request gets a note under the address for the first two minutes instead.

Settings, Access, Tailscale mode:

- **Off**: the sidecar is on the tailnet but serves nothing.
- **Serve**: HTTPS on your tailnet at `https://<CORTEX_TS_NAME>.<tailnet>.ts.net`.
- **Funnel**: the same address on the internet. Funnel needs two-factor sign-in, and two-factor cannot be turned off while Funnel is on.

### Apps on Tailscale

With Serve or Funnel on, the sidecar also forwards port 8791 to core's ports-only listener, on your tailnet only, in both modes. A port is at `http://p<port>.<ip-dashed>.sslip.io:8791`, where the address is the sidecar's tailnet IPv4, such as `100-64-1-2`. Links in Activity use this form when Cortex is opened at its tailnet name.

- They are plain HTTP inside the tailnet's encrypted tunnel. Browser features that need a secure context (service workers, the clipboard, camera and microphone, push) do not work in them.
- Anyone on the tailnet who may reach the sidecar's port 8791 can open them.
- The port forwards to a listener that serves only ports in the box: Cortex itself is not reachable over plain HTTP at the sidecar's address.
- A tailnet access policy that limits ports must allow `tcp:8791` to the sidecar, as well as 443.

MagicDNS answers tailnet names and forwards others, sslip.io included, to the device's usual DNS. Some resolvers, such as routers or Pi-hole with DNS rebinding protection, refuse a public name that resolves to a tailnet address (100.64.0.0/10), and the app's address does not resolve. The fix: in the Tailscale admin console, DNS, add a nameserver such as `1.1.1.1` restricted to the domain `sslip.io` (split DNS).
