# Install

Cortex is one image with two roles: core (the web app, the API, the store and the loop) and box (the workspace and every command). `compose.yml` runs them as two containers. Models run elsewhere: a local Ollama, Ollama Cloud, or any OpenAI-compatible server.

It needs about 2 GB of disk for the image and 1 GB of memory.

The image is `ghcr.io/slashtechno/cortex:<version>`, built for amd64 and arm64. A checkout builds the same image locally. Overrides go in a `.env` beside `compose.yml`; [reference.md](reference.md#environment) lists them.

The first start generates a password. `cortex password show` prints it until the first sign-in. `cortex password set` sets your own from stdin.

## Laptop

1. Install Docker Desktop or OrbStack, and Ollama if models run locally (`ollama pull gemma4:e2b`).
2. Run:

   ```sh
   git clone https://github.com/slashtechno/cortex && cd cortex
   docker compose up --build -d --wait
   docker compose exec core cortex password show
   ```

3. Open `http://localhost:8791` and sign in. Setup offers the Ollama it finds at `host.docker.internal:11434`.

Cortex listens on `127.0.0.1` only. Sleep needs nothing: the containers pause with the machine. A run whose model call broke off while asleep ends as Failed; edit its last message and choose Retry. To reach the laptop from a phone, use [the Tailscale sidecar](access.md#tailscale).

## Home server

With a checkout, as on a laptop, plus a `.env`:

```sh
CORTEX_BIND=0.0.0.0
```

Open `http://<server-address>:8791`. Apps open at `p<port>.192-0-2-10.sslip.io:8791` for a server at `192.0.2.10`.

With Dockge, Portainer or plain compose and no checkout, add `compose.yml` as a stack and set:

```sh
CORTEX_IMAGE=ghcr.io/slashtechno/cortex:0.9.0
CORTEX_BIND=0.0.0.0
```

Then `docker compose pull && docker compose up -d --wait`; in Dockge or Portainer, pull and deploy the stack. `CORTEX_DATA_DIR`, `CORTEX_WORK_DIR` and `CORTEX_SKILLS_DIR` put the data on host folders instead of named volumes.

- If Ollama runs on the server, start it with `OLLAMA_HOST=0.0.0.0` so core reaches it at `host.docker.internal:11434`.
- In Settings, System, check that the nightly backup ran, then copy `backups/` off the machine ([operations.md](operations.md#backups)).
- Push notifications and installing Cortex as an app need HTTPS: use [your own domain](access.md#own-domain) or [Tailscale](access.md#tailscale).

## VPS with HTTPS

Run a reverse proxy such as Caddy in front of core and set `CORTEX_URL`: see [access.md](access.md#own-domain). Leave `CORTEX_BIND` unset so core's own port stays on `127.0.0.1`; Docker's published ports bypass host firewalls such as ufw. On a 1 GB VPS, add 1 to 2 GB of swap.

Without a domain, use [the Tailscale sidecar](access.md#tailscale), which opens no port at all.

## Uninstall

`docker compose down` stops Cortex and keeps its data. `docker compose down -v` also deletes the volumes: the database, the vault, the workspace and every backup inside the data volume.
