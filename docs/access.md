# Access

Cortex is one origin: the web app and its API at the same address. Apps the agent keeps running each get their own address, routed by the gateway, and open only after a sign-in from Cortex. A port in the box is reachable only as an app. Settings, Access shows the address in use and the app addresses it gives.

| Way in | Cortex at | Apps at | HTTPS |
|---|---|---|---|
| Local | `http://localhost:8791` | `http://<app>.localhost:8791` | no |
| LAN | `http://192.0.2.10:8791` | `http://<app>.192-0-2-10.sslip.io:8791` | no |
| Own domain | `https://cortex.example.com` | `https://<app>.apps.example.com` | yes |
| Tailscale sidecar | `https://cortex.<tailnet>.ts.net` | `https://cortex-apps.<tailnet>.ts.net:<port>` | yes |

Push notifications and installing Cortex as an app on a phone need HTTPS.

How an app's port is reached:

- **Local**: the gateway picks the app by the `Host` name, `<app>.localhost`, on the one published port.
- **LAN**: the same, by the sslip.io name, which resolves to the machine's address.
- **Own domain**: a wildcard DNS record and the app URL pattern send `<app>.apps.example.com` to the gateway, which picks the app by name.
- **Tailscale**: the apps sidecar serves each app on its own port of its own name. The gateway picks the app by that port.

No mode publishes an app's port in `compose.yml`. The gateway's one published port carries every app, and the Tailscale sidecars publish nothing.

## Local

The default. The gateway publishes `127.0.0.1:8791` and nothing else can reach it. `CORTEX_PORT` in `.env` changes the port.

## LAN

In `.env` beside `compose.yml`:

```sh
CORTEX_BIND=0.0.0.0
```

Then `docker compose up -d --wait`. Cortex answers on the machine's address. An IP address needs no `CORTEX_HOSTS` entry. App hostnames use sslip.io, a public DNS name that resolves `<app>.192-0-2-10.sslip.io` to `192.0.2.10`, so the device needs working DNS.

## Own domain

A front on the host terminates HTTPS and proxies to the gateway. It must:

- pass the `Host` header through unchanged;
- not buffer responses (the live stream is server-sent events);
- allow idle connections of at least an hour;
- send `X-Forwarded-For` and `X-Forwarded-Proto`.

In `.env`:

```sh
CORTEX_HOSTS=cortex.example.com
CORTEX_COOKIE_SECURE=1
```

`CORTEX_HOSTS` takes several names separated by spaces. A name missing from it is treated as an app's, and the page says which name to add.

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

For apps, add a wildcard DNS record such as `*.apps.example.com` with a wildcard certificate, proxy it the same way, and enter `https://{app}.apps.example.com` as the app URL pattern in Settings, Access. Caddy issues wildcard certificates only with a DNS provider module.

A front that runs in Docker (Traefik, cloudflared) cannot reach the host's `127.0.0.1`. Attach it to the Cortex project's `front` network and point it at `gateway:8080` instead.

## Tailscale

The `tailscale` profile adds a sidecar with its own machine name on your tailnet, separate from any Tailscale on the host. In `.env`:

```sh
COMPOSE_PROFILES=tailscale
TS_AUTHKEY=tskey-auth-...
CORTEX_TS_NAME=cortex
```

Then `docker compose up -d --wait`. Without `TS_AUTHKEY` the sidecar waits, and Settings, Access shows its sign-in link. The tailnet needs MagicDNS and HTTPS certificates turned on.

The profile starts two sidecars: Cortex's, and one for apps named `<CORTEX_TS_NAME>-apps` (`CORTEX_TS_APPS_NAME` changes it). Both use `TS_AUTHKEY`, so the key must be reusable, or set `TS_APPS_AUTHKEY` to a second key, or to nothing (`TS_APPS_AUTHKEY=`) to sign the apps sidecar in with a link. A sidecar without a key shows its sign-in link in Access.

If the tailnet refuses the key (expired, revoked or mistyped), Access shows "Auth key refused" with Tailscale's reason, and the sidecar restarts until the key changes. Replace `TS_AUTHKEY`, or remove it to sign in with a link.

The first HTTPS certificate takes about a minute. Core asks the sidecar for it as soon as Serve or Funnel is on, and Access shows "Getting a certificate" until it exists; the address times out until then. A sidecar that will not answer that request gets a note under the address for the first two minutes instead.

Settings, Access, Tailscale mode:

- **Off**: the sidecar is on the tailnet but serves nothing.
- **Serve**: HTTPS on your tailnet at `https://<CORTEX_TS_NAME>.<tailnet>.ts.net`.
- **Funnel**: the same address on the internet. Funnel needs two-factor sign-in, and two-factor cannot be turned off while Funnel is on.

### Apps on Tailscale

With Serve or Funnel on, each app is at `https://<CORTEX_TS_APPS_NAME>.<tailnet>.ts.net:<port>`, on your tailnet only, in both modes. Its port starts at 10001, and the app keeps it until it is deleted. Open in Activity uses this address when Cortex is opened at its tailnet name.

Apps are on a different name from Cortex, and Cortex's sign-in cookie is sent only to Cortex's name. Cortex's API refuses any change requested from another origin, an app's included. Apps share one name with each other, so a browser sends each app's cookies to the others; the gateway removes every Cortex cookie, and each app's sign-in opens only its own port.

Updating to this needs the new `compose.yml`, since `docker compose pull` updates the images only.
