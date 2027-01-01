# Cortex

Give work to coding agents from any browser, and come back when it is done. They work in small Linux machines of
yours, called boxes, which [pouch](https://github.com/slashtechno/pouch) makes. They keep going with your laptop closed.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/session-dark.png">
  <img alt="A session in which the agent asks before it changes a file, with the change shown" src="docs/images/session-light.png">
</picture>

Use Claude Code with a Claude plan or key. Use [fx](https://github.com/vercel-labs/fx) with a ChatGPT plan, an API key
or a model on your own machine. Or add another agent, such as [OpenCode](https://opencode.ai) with its free models.

You see every step, the files that changed, and the box's browser live. Edit a message to go back, and the files can go
back too. Turn on "Ask before every change" when you want to look at each one first.

Agents can push to your Git server and sign commits, read and send mail, look in your calendar, use Notion and other
MCP servers, and use your own browser on the sites you allow. Your passwords and Git keys stay in Cortex. A schedule
gives them work while you are away, and your phone tells you about the result.

<table><tr>
  <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/home-dark.png"><img alt="Home: one session needs you, one has a new result, one is working" src="docs/images/home-light.png"></picture></td>
  <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/schedules-dark.png"><img alt="Schedules, each with its next time" src="docs/images/schedules-light.png"></picture></td>
</tr></table>

## Start

You need Docker and a pouch server.

```sh
git clone https://github.com/slashtechno/cortex && cd cortex
docker compose up -d --build
docker compose logs cortex    # has a link in it: open it and choose a password
```

Cortex then asks for the address of your pouch server and an account for models. No pouch server yet?
[Installing](docs/install.md) shows how to run both on one computer.

## Read on

- [Installing](docs/install.md): HTTPS, your phone, updates and backups
- [Using Cortex](docs/using.md): other agents, Git, mail, your browser, schedules, the terminal
- [Security](docs/security.md): what is protected from what, and what is not
- [Changing the code](docs/developing.md): a tour, and how to add things
- [Roadmap](ROADMAP.md)

[MIT](LICENSE)
