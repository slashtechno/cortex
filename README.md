# Cortex

Give work to coding agents from any browser, and come back to it when it is done. Claude Code,
[fx](https://github.com/vercel-labs/fx) or [OpenCode](https://opencode.ai) works in a small Linux machine of yours, made by
[pouch](https://github.com/slashtechno/pouch). It keeps going with your laptop closed.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/session-dark.png">
  <img alt="A session in which the agent asks before it changes a file, with the change shown" src="docs/images/session-light.png">
</picture>

- **Any model.** A Claude or ChatGPT plan, an API key, Ollama Cloud, OpenCode's free models, or a model on your own machine.
- **You see what happens.** Every step is in the chat, with the files it changed, its browser
  live, and a terminal. Edit a message to go back, and the files go back too.
- **It asks first.** Choose in each session whether the agent asks before every change, or only
  when it is unsure. OpenCode can do the first, or not ask at all: see [Security](docs/security.md).
- **It reaches what you connect.** Mail, a calendar, Notion and other MCP servers, and your own browser on the
  sites you allow. Your passwords stay in Cortex.
- **It works while you are away.** A schedule starts a session, or continues one. Your phone tells you about the result.

<table><tr>
  <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/home-dark.png"><img alt="Home: one session needs you, one has a new result, one is working" src="docs/images/home-light.png"></picture></td>
  <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/schedules-dark.png"><img alt="Schedules, each with its next time" src="docs/images/schedules-light.png"></picture></td>
</tr></table>

## Start

You need a pouch server and Docker.

```sh
git clone https://github.com/slashtechno/cortex && cd cortex
docker compose up -d --build
docker compose logs cortex    # has a link in it: open it and choose a password
```

Cortex then asks for the address of your pouch server and an account for models.
[Installing](docs/install.md) has other ways: both on one computer, HTTPS, and your phone.

## More

- [Installing](docs/install.md), updating and backups
- [Security](docs/security.md): what is protected from what, and what is not
- [AGENTS.md](AGENTS.md): how the code is arranged, for people too
- [Roadmap](ROADMAP.md)

[MIT](LICENSE)
