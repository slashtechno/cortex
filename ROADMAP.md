# Roadmap

What may come next. Small: at most ten entries, each saying what you would get. What is done is removed.

- **The extension in Chrome's store**, so that it installs with one click and updates itself.
- **A limit on agents writing to each other**, for people who pay per use. Nothing stops two agents that keep answering each other.
- **Agents on your own computer**, through a small program there that connects to Cortex. Chat only, without the box's panels, and only in folders you list on that computer.
- **Commands checked by a model of another account**, such as a local model checked by one from your OpenAI key. Today OpenCode can only use one of the same account.
- **An agent that gets its own part of a chat back.** When a chat returns to an account it used before, such as Claude after its usage limit, the agent gets everything as text. It could open its own conversation again, and get only what came since as text. An edit of an older message then has to drop every conversation that went past it.

## Watching

- **Signing with SSH keys only**, without the code for GPG, once GitHub and the other big Git servers accept post-quantum SSH signing keys. GitLab.com does already.
- **Without version 1 of the Agent Client Protocol.** To be dropped as soon as OpenCode ([#44877](https://github.com/anomalyco/opencode/pull/44877)) and Antigravity have version 2, which says what still runs in the background. Then these go: `acp-v1.ts`, staying open after a reply (`stayOpen` and `speaksAgain` in `agent.ts`, the state `open`, `closeAll`, `closeIfOpen`), the setting "Close a quiet agent after", and `before` and `after` in `reader.ts`.
- **OpenCode's own Auto.** Cortex installs a plugin that checks commands. Delete it once OpenCode has this built in ([#37564](https://github.com/anomalyco/opencode/issues/37564)).
- **Claude Code over the Agent Client Protocol**, like the other agents, once its stable version can go back to an earlier message and confirm that a message sent mid-task arrived. To be dropped then: all of `claude.ts`, with its own code for questions, efforts and context.
- **Two unfinished parts of Codex.** Questions need its setting `default_mode_request_user_input`: delete both lines about that in `kinds.ts` as soon as it is on by default. And it can say which efforts it has before a session starts (`session/options`): once that is in the protocol, add effort to Defaults.
