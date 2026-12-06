// The `cortex` commands, for the CLI's usage line and the generated reference.
export const COMMANDS = [
  { usage: "cortex password show", does: "Prints the generated first password while its file exists; the file is deleted after the first sign-in." },
  { usage: "cortex password reset", does: "Sets, saves and prints a new password, and signs every device out." },
  { usage: "cortex password set", does: "Reads a new password from stdin, and signs every device out." },
  { usage: "cortex two-factor off", does: "Turns two-factor sign-in off, for a lost authenticator and recovery codes. Funnel drops to Serve." },
  { usage: "cortex passkeys clear", does: "Removes every passkey, for a lost or stolen device. The password still signs in." },
  { usage: "cortex restore <backup.tar>", does: "With Cortex stopped, backs up the current state, then restores the backup. Refuses a backup from a newer version." },
] as const;

export const USAGE = `Usage: ${COMMANDS.map((c) => c.usage).join(" | ")}`;
