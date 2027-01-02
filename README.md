# Cortex

Give work to coding agents from any browser, and come back when it is done. They work in small Linux machines of
yours, called boxes, which [pouch](https://github.com/slashtechno/pouch) makes. On a server, they keep
going with your laptop closed.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/session-dark.png">
  <img alt="A session in which the agent asks before it changes a file, with the change shown" src="docs/images/session-light.png">
</picture>

Use the agent you like: Claude Code with a Claude plan, Codex with a ChatGPT plan, or
[OpenCode](https://opencode.ai) with an API key or a model on your own machine. Any other agent that speaks the
[Agent Client Protocol](https://agentclientprotocol.com) can be added. Memories, skills and schedules are in Cortex, so
they stay when you change agents.

You see every step, the files that changed, and the box's browser live. Edit a message to go back, and the files can go
back too. Choose Ask instead of Auto when you want to look at each change first.

A schedule gives agents work while you are away, and your phone tells you about the result.

You can also let agents use things of yours. Each is off until you add it, and you can turn it off again for any box:

- **[Your own browser](docs/using.md#your-own-browser)**, signed in as you, only on the sites you allow
- **[Your mail and calendar](docs/using.md#mail-calendars-and-other-services)**, to read, sort and answer mail and to see what is planned
- **Notion and other services**, through MCP
- **[Your Git keys](docs/using.md#pushing-and-signing-with-git)**, to push and to sign commits

Cortex keeps the passwords and keys for these, and never puts them in a box.

<table><tr>
  <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/home-dark.png"><img alt="Home: one session needs you, one has a new result, one is working" src="docs/images/home-light.png"></picture></td>
  <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/schedules-dark.png"><img alt="Schedules, each with its next time" src="docs/images/schedules-light.png"></picture></td>
</tr></table>

## Start

You need Docker and a pouch server.

```sh
git clone https://github.com/slashtechno/cortex && cd cortex
docker compose up -d
docker compose logs cortex    # has a link in it: open it and choose a password
```

Cortex then asks for the address of your pouch server and an account for models. No pouch server yet?
[Installing](docs/install.md) shows how to run both on one computer.

## Read on

- [Installing](docs/install.md): HTTPS, your phone, updates and backups
- [Using Cortex](docs/using.md): other agents, Git, mail, your browser, schedules, memory and skills, the terminal
- [Security](docs/security.md): what is protected from what, and what is not
- [Changing the code](docs/developing.md): a tour, and how to add things
- [Roadmap](ROADMAP.md)

[MIT](LICENSE)
