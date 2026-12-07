# Install

Cortex runs as three containers (gateway, core, box) built from a checkout by one `compose.yml`. It needs Docker with Compose v2 and about 2 GB of disk for the images. Models run elsewhere: a local Ollama, Ollama Cloud, or any OpenAI-compatible server.

Every target starts the same way:

```sh
git clone https://github.com/slashtechno/cortex && cd cortex
docker compose up --build -d --wait
docker compose exec core cortex password show
```

`up --build -d --wait` builds the images, then returns once all three containers are healthy. The password is generated on first start; the command prints it until the first sign-in, after which its file is deleted. To set your own, run `docker compose exec -T core cortex password set` and type it on stdin.

No `.env` file is needed. Overrides go in a `.env` beside `compose.yml`; [reference.md](reference.md#environment) lists them.

## Laptop that sleeps (macOS)

1. Install Docker Desktop or OrbStack, and Ollama if models run locally (`ollama pull gemma4:e2b`).
2. Run the four commands above.
3. Open `http://localhost:8791` and sign in.
4. Setup offers the local Ollama it finds at `host.docker.internal:11434`. Pick a default model, then start a task.

Sleep needs nothing: containers pause with the machine and carry on when it schedules. A run whose model call broke off while asleep ends as Failed; edit its last message and choose Retry to run it again.

The gateway listens on `127.0.0.1` only. To reach this laptop from a phone, use [the Tailscale sidecar](access.md#tailscale).

## Home server (Linux)

1. Install Docker Engine and the Compose plugin from Docker's repository.
2. In the folder with `compose.yml`, create `.env`:

   ```sh
   CORTEX_BIND=0.0.0.0
   ```

3. Run the four commands above.
4. Open `http://<server-address>:8791`, for example `http://192.0.2.10:8791`. Apps open at `<app>.192-0-2-10.sslip.io`.
5. If Ollama runs on the server itself, start it with `OLLAMA_HOST=0.0.0.0` so the core container can reach it at `host.docker.internal:11434`.
6. In Settings, Storage, check that the nightly backup ran, then copy `backups/` off the machine (see [operations.md](operations.md#backups)).

Browsers allow push notifications and installing Cortex as an app only over HTTPS. Plain HTTP on the LAN works for everything else; for HTTPS, use [your own domain](access.md#own-domain) or [Tailscale](access.md#tailscale).

## VPS (Linux)

1. Install Docker Engine and the Compose plugin. Leave `CORTEX_BIND` unset: the gateway stays on `127.0.0.1`, and Docker's published ports bypass host firewalls such as ufw.
2. Run the four commands above. Nothing is reachable from the internet yet.
3. Choose one way in (see [access.md](access.md)):
   - your own domain, with Caddy or nginx on the host in front of `127.0.0.1:8791`;
   - the Tailscale sidecar, with no open port at all.
4. Sign in, then turn on two-factor sign-in in Settings, Account.
5. Check Settings, About: every line should read as reachable.

## Uninstall

`docker compose down` stops Cortex and keeps its data. `docker compose down -v` also deletes the volumes: the database, the vault, the workspace and every backup inside the data volume.
