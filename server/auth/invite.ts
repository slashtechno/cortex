// Run by hand while Cortex is stopped, by somebody who is locked out: prints a link for the first admin.
import { onlyOidc } from "./oidc.ts";
import { issueToken, listUsers } from "./users.ts";

const admin = listUsers().find(({ admin }) => admin);
const address = process.env.CORTEX_URL ?? "http://localhost:8792";
if (onlyOidc)
  console.log(
    "People sign in through the login server. To use a password too, set CORTEX_OIDC_ONLY=false first.",
  );
else if (admin) console.log(`${address}/invite/${issueToken(admin.id, "invite")}`);
else console.log("Nobody is here yet. Start Cortex, and its log has a link.");
