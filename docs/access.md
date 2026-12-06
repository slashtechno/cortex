# Access

Cortex is one origin: the web app and its API at the same address. Apps the agent keeps running each get their own hostname, routed by the gateway, and open in any browser signed in to Cortex. A port in the box is reachable only as an app. Settings, Access shows the address in use and the app hostnames it gives.

| Way in | Cortex at | Apps at | HTTPS |
|---|---|---|---|
| Local | `http://localhost:8791` | `http://<app>.localhost:8791` | no |
| LAN | `http://192.0.2.10:8791` | `http://<app>.192-0-2-10.sslip.io:8791` | no |
| Own domain | `https://cortex.example.com` | `https://<app>.apps.example.com` | yes |
| Tailscale sidecar | `https://cortex.<tailnet>.ts.net` | `http://<app>.100-64-1-2.sslip.io:8791` (tailnet only) | Cortex only |

Push notifications and installing Cortex as an app on a phone need HTTPS.

The gateway picks an app by its hostname in every mode. No mode publishes an app's port in `compose.yml`: the gateway's one published port carries every app, and the Tailscale sidecar publishes nothing.

## Opening an app

An app's address is a plain link: bookmark it, copy it, or open it on another device.

1. A browser with no cookie for the app is redirected to Cortex, at `/api/apps/open?app=<name>&next=<path>`.
2. Cortex asks for a sign-in if the browser has none, then redirects to the app's host with a code that works once, for 60 seconds, on that host.
3. The app's host trades the code for its own cookie and redirects to the page first asked for.

The app's cookie lasts as long as a Cortex sign-in. Only page loads are redirected: a request a page's script makes after the cookie has expired gets 401 until the page is reloaded.

The sign-in happens at the Cortex address the app's host belongs to: `localhost` for `<app>.localhost`, the address inside an sslip.io name, the tailnet name for the sidecar's address, and for an app URL pattern the first name in `CORTEX_HOSTS`, on the pattern's protocol and port.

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

`CORTEX_HOSTS` takes several names separated by spaces; apps on an app URL pattern sign in at the first. A name missing from it is treated as an app's, and the page says which name to add.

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

If the tailnet refuses the key (expired, revoked or mistyped), Access shows "Auth key refused" with Tailscale's reason, and the sidecar restarts until the key changes. Replace `TS_AUTHKEY`, or remove it to sign in with a link.

The first HTTPS certificate takes about a minute. Core asks the sidecar for it as soon as Serve or Funnel is on, and Access shows "Getting a certificate" until it exists; the address times out until then. A sidecar that will not answer that request gets a note under the address for the first two minutes instead.

Settings, Access, Tailscale mode:

- **Off**: the sidecar is on the tailnet but serves nothing.
- **Serve**: HTTPS on your tailnet at `https://<CORTEX_TS_NAME>.<tailnet>.ts.net`.
- **Funnel**: the same address on the internet. Funnel needs two-factor sign-in, and two-factor cannot be turned off while Funnel is on.

### Apps on Tailscale

With Serve or Funnel on, the sidecar also forwards port 8791 to the gateway's apps-only listener, on your tailnet only, in both modes. Each app is at `http://<app>.<ip-dashed>.sslip.io:8791`, where the address is the sidecar's tailnet IPv4, such as `100-64-1-2`. Apps have this address when Cortex is opened at its tailnet name, and sign in there.

- Apps are plain HTTP inside the tailnet's encrypted tunnel. Browser features that need a secure context (service workers, the clipboard, camera and microphone, push) do not work in them.
- Apps are on sslip.io, a different site from Cortex's `ts.net` name, so Cortex's sign-in cookie never reaches them. The gateway strips Cortex's cookies before proxying to an app.
- The port forwards to a listener that serves only apps: Cortex itself is not reachable over plain HTTP at the sidecar's address.
- A tailnet access policy that limits ports must allow `tcp:8791` to the sidecar, as well as 443.

MagicDNS answers tailnet names and forwards others, sslip.io included, to the device's usual DNS. Some resolvers, such as routers or Pi-hole with DNS rebinding protection, refuse a public name that resolves to a tailnet address (100.64.0.0/10), and the app's address does not resolve. The fix: in the Tailscale admin console, DNS, add a nameserver such as `1.1.1.1` restricted to the domain `sslip.io` (split DNS).
