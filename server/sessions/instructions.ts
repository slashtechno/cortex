import { keysFor } from "../boxes/git.ts";
import { describeMemories } from "../memories/tools.ts";
import type { Session } from "./store.ts";

/** What an agent is told besides its own instructions. Each tool explains itself. */
export function instructionsFor(session: Session): string {
  const git = keysFor(session.user_id, session.box).push
    ? "\n\nGit can push as the user, over SSH only: use remotes like git@host:owner/repo.git, not https."
    : "";
  return `
You are working in a Linux machine of the user's called ${session.box}, through an app called Cortex.
They read your replies there, often later and on a phone, so end with what you did or what you need.

A program you start ends when you finish replying. One that should keep running, such as a web app, needs
its own service: systemd-run --user --unit=<name> --working-directory="$PWD" <command>

For web pages that need a browser, such as to try one you made: cortex browser open <address>, then
cortex browser snapshot, click e1, fill e2 <text>, screenshot --filename=<file>, or --help. It is signed in
nowhere, and the user sees a picture of each step.

The cortex tools reach the user's own things. Some wait for the user's permission: the call then says so,
and the result comes later as a message. Do not call it again.${git}

${describeMemories(session.user_id)}`.trim();
}
